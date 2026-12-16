import { NextRequest, NextResponse } from 'next/server';
import { accountRecordScope } from '../../../lib/team-request-access';
import { getApiSession } from '../../../lib/api-auth';
import { databaseError, workspaceApiError } from '../../../lib/workspace-api';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { mineFilter } from '../../../lib/record-owners';
import { staffRecordScope } from '../../../lib/staff-records';
import { taskScope } from '../../../lib/task-access';

type SearchKind = 'client' | 'lead' | 'policy' | 'claim' | 'task' | 'document';

interface SearchResult {
  id: string;
  kind: SearchKind;
  title: string;
  detail: string;
  href: string;
  occurredAt: string | null;
}

interface SearchQueryResult<T> {
  data: T[] | null;
  error: { message: string; code?: string } | null;
}

interface ClientRow {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  created_at: string;
}

interface LeadRow {
  id: string;
  full_name: string;
  line_of_business: string | null;
  status: string | null;
  created_at: string;
}

interface PolicyRow {
  id: string;
  client_id: string | null;
  account_id: string | null;
  insured_name: string | null;
  carrier: string | null;
  line_of_business: string | null;
  policy_number: string | null;
  created_at: string;
}

interface ClaimRow {
  id: string;
  client_id: string | null;
  account_id: string | null;
  claim_number: string | null;
  type: string;
  status: string;
  description: string | null;
  created_at: string;
}

interface TaskRow {
  id: string;
  subject: string;
  description: string | null;
  related_type: string | null;
  related_id: string | null;
  account_id: string | null;
  due_date: string | null;
  created_at: string;
}

interface FileRow {
  id: string;
  client_id: string;
  file_name: string;
  file_type: string | null;
  uploaded_at: string | null;
  created_at: string;
}

async function rows<T>(query: PromiseLike<SearchQueryResult<T>>): Promise<T[]> {
  const result = await query;
  if (result.error) throw databaseError(result.error);
  return result.data ?? [];
}

function pattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}

async function visibleClientIds(
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>,
  actor: string,
  ids: string[],
  scope: 'agency' | 'assigned' | null,
): Promise<Set<string>> {
  if (scope === 'agency') return new Set(ids);
  if (scope !== 'assigned' || ids.length === 0) return new Set();
  const visible = await rows(db.from('clients').select('id').in('id', ids).or(mineFilter(actor)));
  return new Set(visible.map((row) => row.id));
}

function push<T>(
  results: SearchResult[],
  kind: SearchKind,
  items: T[],
  fields: (item: T) => Omit<SearchResult, 'kind'>,
): void {
  for (const item of items) {
    if (results.filter((result) => result.kind === kind).length >= 8) break;
    const mapped = fields(item);
    if (!results.some((result) => result.kind === kind && result.id === mapped.id)) {
      results.push({ ...mapped, title: mapped.title.slice(0, 180), detail: mapped.detail.slice(0, 240), kind });
    }
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;

  const term = request.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (term.length < 2) return NextResponse.json({ results: [] });
  if (term.length > 100) return NextResponse.json({ message: 'Search terms must be 100 characters or fewer.' }, { status: 400 });

  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });

  try {
    const search = pattern(term);
    const results: SearchResult[] = [];
    const clientScope = accountRecordScope(session.teamAccess, 'accounts.view');
    const leadScope = staffRecordScope(session.teamAccess, 'leads');
    const policyScope = staffRecordScope(session.teamAccess, 'policies');
    const documentScope = accountRecordScope(session.teamAccess, 'documents.view');
    const taskAccess = taskScope(session.teamAccess, 'tasks.view');

    if (clientScope) {
      const findClient = (field: 'full_name' | 'email' | 'phone') => {
        let query = db.from('clients').select('id,full_name,email,phone,created_at')
          .ilike(field, search).order('created_at', { ascending: false }).limit(8);
        if (clientScope === 'assigned') query = query.or(mineFilter(session.user.id));
        return rows<ClientRow>(query);
      };
      const matches = (await Promise.all([findClient('full_name'), findClient('email'), findClient('phone')])).flat();
      push(results, 'client', matches, (item) => ({
        id: item.id,
        title: item.full_name,
        detail: item.email || item.phone || 'Client account',
        href: `/clients/${item.id}`,
        occurredAt: item.created_at,
      }));
    }

    if (leadScope) {
      const findLead = (field: 'full_name' | 'email' | 'phone' | 'line_of_business') => {
        let query = db.from('leads').select('id,full_name,line_of_business,status,created_at')
          .ilike(field, search).is('archived_at', null).order('created_at', { ascending: false }).limit(8);
        if (leadScope === 'assigned') query = query.or(mineFilter(session.user.id));
        return rows<LeadRow>(query);
      };
      const matches = (await Promise.all([
        findLead('full_name'), findLead('email'), findLead('phone'), findLead('line_of_business'),
      ])).flat();
      push(results, 'lead', matches, (item) => ({
        id: item.id,
        title: item.full_name,
        detail: [item.line_of_business, item.status].filter(Boolean).join(' · ') || 'Lead',
        href: `/leads?lead=${encodeURIComponent(item.id)}`,
        occurredAt: item.created_at,
      }));
    }

    const accountScope = accountRecordScope(session.teamAccess, 'accounts.view');
    if (policyScope || documentScope) {
      if (policyScope) {
        const findPolicy = (field: 'policy_number' | 'insured_name' | 'carrier') => {
          const query = db.from('policies').select('id,client_id,account_id,insured_name,carrier,line_of_business,policy_number,created_at')
            .ilike(field, search).order('created_at', { ascending: false }).limit(40);
          return rows<PolicyRow>(query);
        };
        const candidates = (await Promise.all([
          findPolicy('policy_number'), findPolicy('insured_name'), findPolicy('carrier'),
        ])).flat();
        const visibleIds = await visibleClientIds(db, session.user.id,
          candidates.map((item) => item.account_id ?? item.client_id).filter((id): id is string => Boolean(id)), accountScope);
        const matches = candidates.filter((item) => policyScope === 'agency' || visibleIds.has(item.account_id ?? item.client_id ?? ''));
        push(results, 'policy', matches, (item) => ({
          id: item.id,
          title: item.policy_number || item.insured_name || 'Policy',
          detail: [item.insured_name, item.carrier, item.line_of_business].filter(Boolean).join(' · '),
          href: '/policies',
          occurredAt: item.created_at,
        }));
      }

      if (policyScope) {
        const findClaim = (field: 'claim_number' | 'description') => {
          const query = db.from('claims').select('id,client_id,account_id,claim_number,type,status,description,created_at')
            .ilike(field, search).order('created_at', { ascending: false }).limit(40);
          return rows<ClaimRow>(query);
        };
        const candidates = (await Promise.all([findClaim('claim_number'), findClaim('description')])).flat();
        const visibleIds = await visibleClientIds(db, session.user.id,
          candidates.map((item) => item.account_id ?? item.client_id).filter((id): id is string => Boolean(id)), accountScope);
        const matches = candidates.filter((item) => policyScope === 'agency' || visibleIds.has(item.account_id ?? item.client_id ?? ''));
        push(results, 'claim', matches, (item) => ({
          id: item.id,
          title: item.claim_number || item.type,
          detail: [item.type, item.status, item.description].filter(Boolean).join(' · '),
          href: '/claims',
          occurredAt: item.created_at,
        }));
      }

      if (documentScope) {
        const findFile = async (field: 'file_name') => {
          const query = db.from('client_files').select('id,client_id,file_name,file_type,uploaded_at,created_at')
            .ilike(field, search).order('created_at', { ascending: false }).limit(40);
          return rows<FileRow>(query);
        };
        const candidates = await findFile('file_name');
        const visibleIds = await visibleClientIds(db, session.user.id,
          candidates.map((item) => item.client_id), accountRecordScope(session.teamAccess, 'accounts.view'));
        const matches = candidates.filter((item) => documentScope === 'agency' || visibleIds.has(item.client_id));
        push(results, 'document', matches, (item) => ({
          id: item.id,
          title: item.file_name,
          detail: item.file_type || 'Client document',
          href: `/clients/${item.client_id}?tab=files`,
          occurredAt: item.uploaded_at ?? item.created_at,
        }));
      }
    }

    if (taskAccess) {
      const taskQuery = (field: 'subject' | 'description') => {
        if (taskAccess === 'assigned') {
          return db.rpc('team_assigned_workspace_tasks', {
            p_actor: session.user.id, p_include_archived: false,
          }).select('id,subject,description,related_type,related_id,account_id,due_date,created_at')
            .eq('status', 'open').ilike(field, search).order('due_date', { ascending: true, nullsFirst: false }).limit(8)
            .then((result) => {
              if (result.error) throw databaseError(result.error);
              return Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];
            });
        }
        let query = db.from(taskAccess === 'self' ? 'tasks' : 'active_workspace_tasks')
          .select('id,subject,description,related_type,related_id,account_id,due_date,created_at')
          .eq('status', 'open').ilike(field, search).order('due_date', { ascending: true, nullsFirst: false }).limit(8);
        if (taskAccess === 'self') {
          query = query.eq('created_by_user_id', session.user.id).is('related_id', null).is('account_id', null);
        }
        return rows<TaskRow>(query);
      };
      const matches = (await Promise.all([taskQuery('subject'), taskQuery('description')])).flat();
      push(results, 'task', matches, (item) => ({
        id: item.id,
        title: item.subject,
        detail: item.due_date ? `Due ${item.due_date}` : item.description || 'Open task',
        href: '/tasks',
        occurredAt: item.due_date ?? item.created_at,
      }));
    }

    return NextResponse.json({ results: results.slice(0, 40) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'search');
  }
}
