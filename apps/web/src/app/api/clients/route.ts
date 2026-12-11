import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { apiActorName, getApiSession, requireApiSession } from '../../../lib/api-auth';
import { operationErrorStatus } from '../../../lib/policy-identity';
import { loadAccountLifecycles } from '../../../lib/account-lifecycle';
import { workspaceApiError, friendlyErrorMessage } from '../../../lib/workspace-api';
import { prepareDriverAssets, validateAccountIntakeDetails } from '../../../lib/agent-lead-intake';
import { isRecord, isUuid, validateAsset, type ValidatedAsset } from '../../../lib/workspace-validation';
import { WorkspaceError } from '../../../lib/record-scope';
import { databaseError } from '../../../lib/workspace-api';
import { accountRecordScope } from '../../../lib/team-request-access';
import { isAssignedTo, loadOwnerLabels, mineFilter, ownerLabels } from '../../../lib/record-owners';

const RESTRICTED_ACCOUNT_EDIT_FIELDS = new Set(['id', 'full_name', 'phone', 'email', 'address', 'source', 'account_type', 'since_date']);
const BASIC_ACCOUNT_FIELDS = 'id,full_name,phone,email,address,source,account_type,since_date';

interface NewClientPayload {
  intake_details?: unknown;
  id?: string;
  full_name?: string;
  phone?: string;
  email?: string;
  address?: string;
  source?: string;
  account_type?: 'unknown' | 'personal' | 'commercial';
  assigned_producer?: string | null;
  csr?: string | null;
  since_date?: string | null;
  email_consent?: boolean;
  sms_consent?: boolean;
  preferred_channel?: string;
  policy_effective_at?: string | null;
  last_viewed_at?: string | null;
  last_activity_at?: string | null;
}

function normalizeIsoDate(value: string | null | undefined): string | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authError = await requireApiSession(request);
  if (authError) return authError;

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  }

  const actionableCount = request.nextUrl.searchParams.get('actionableCount') === 'true';

  if (actionableCount) {
    const { data, error } = await supabase.rpc('get_actionable_clients_count');
    if (error) {
      return NextResponse.json({ message: friendlyErrorMessage(error) }, { status: 500 });
    }

    return NextResponse.json({ count: typeof data === 'number' ? data : 0 }, { status: 200 });
  }

  let query = supabase
    .from('clients')
    .select('id,full_name,phone,email,address,source,account_type,assigned_producer,csr,agent_user_id,csr_user_id,since_date,email_consent,sms_consent,preferred_channel,created_at,policy_effective_at,last_viewed_at,last_activity_at');
  const search = request.nextUrl.searchParams.get('q')?.trim();
  if (search) query = query.ilike('full_name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
  const queryResult = await query.order('created_at', { ascending: false }).limit(100);

  const { data, error } = queryResult;

  if (error) {
    return NextResponse.json({ message: friendlyErrorMessage(error) }, { status: 500 });
  }

  try {
    const rows = data ?? [];
    const [lifecycles, labels] = await Promise.all([loadAccountLifecycles(supabase, rows.map((row) => row.id)), loadOwnerLabels(supabase)]);
    return NextResponse.json(rows.map((row) => ({ ...row, ...ownerLabels(labels, row), lifecycle: lifecycles.get(row.id) })), { status: 200 });
  } catch (failure) {
    return workspaceApiError(failure, 'clients/get');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  }

  const payload = (await request.json()) as NewClientPayload;

  if (!payload.full_name || payload.full_name.trim().length === 0) {
    return NextResponse.json({ message: 'full_name is required.' }, { status: 400 });
  }

  let intakeDetails: ReturnType<typeof validateAccountIntakeDetails> | undefined;
  let assets: ValidatedAsset[] = [];
  try {
    if (payload.intake_details !== undefined) {
      intakeDetails = validateAccountIntakeDetails(payload.intake_details);
      assets = prepareDriverAssets(intakeDetails.drivers).map((asset) => {
        const result = validateAsset({ ...asset, source: 'client_reported' });
        if (typeof result === 'string') throw new WorkspaceError(result, 400);
        return result;
      });
    }
  } catch (error) { return workspaceApiError(error, 'clients/intake'); }

  const insertResult = await supabase
    .from('clients')
    .insert([
      {
        full_name: payload.full_name.trim(),
        phone: payload.phone?.trim() || null,
        email: payload.email?.trim() || null,
        address: payload.address?.trim() || null,
        source: payload.source?.trim() || null,
        account_type: payload.account_type ?? 'unknown',
        assigned_producer: payload.assigned_producer?.trim() || null,
        csr: payload.csr?.trim() || null,
        since_date: payload.since_date ?? null,
        email_consent: payload.email_consent ?? false,
        sms_consent: payload.sms_consent ?? false,
        preferred_channel: payload.preferred_channel?.trim() || 'email',
        ...(intakeDetails ? { intake_details: intakeDetails } : {}),
      },
    ])
    .select('*')
    .single();

  const { data, error } = insertResult;

  if (error) {
    return NextResponse.json({ message: friendlyErrorMessage(error) }, { status: 500 });
  }

  if (assets.length) {
    try {
      const saved = await supabase.from('client_assets').insert(assets.map((asset) => ({
        client_id: data.id, lead_id: null, title: asset.title, asset_type: asset.asset_type, created_by: apiActorName(session.user),
        metadata: { version: 1, details: asset.details, source: asset.source, reported_at: new Date().toISOString() },
      })));
      if (saved.error) throw databaseError(saved.error);
    } catch (failure) {
      const cleanup = await supabase.from('clients').delete().eq('id', data.id);
      if (cleanup.error) {
        console.error('[clients/intake/rollback]', cleanup.error);
        return NextResponse.json({ id: data.id, message: 'The account could not be completed or fully removed. Open this account before retrying; do not create a duplicate.' }, { status: 500 });
      }
      return workspaceApiError(failure, 'clients/intake/assets');
    }
  }

  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const scope = accountRecordScope(session.teamAccess, 'accounts.edit');
  if (!scope) return NextResponse.json({ message: 'You do not have access to edit accounts.' }, { status: 403 });
  const restricted = session.teamAccess?.mode === 'restricted';

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  }

  let payload: unknown;
  try { payload = await request.json(); } catch { return NextResponse.json({ message: 'Invalid account update.' }, { status: 400 }); }
  if (!isRecord(payload) || !isUuid(payload.id)) {
    return NextResponse.json({ message: 'A valid account id is required.' }, { status: 400 });
  }
  if (restricted && Object.keys(payload).some((field) => !RESTRICTED_ACCOUNT_EDIT_FIELDS.has(field))) {
    return NextResponse.json({ message: 'This update includes fields outside your account editing access.' }, { status: 403 });
  }

  const updates: Record<string, string | boolean | null> = {};
  if (typeof payload.full_name === 'string') updates.full_name = payload.full_name.trim();
  if (typeof payload.phone === 'string') updates.phone = payload.phone.trim() || null;
  if (typeof payload.email === 'string') updates.email = payload.email.trim() || null;
  if (typeof payload.address === 'string') updates.address = payload.address.trim() || null;
  if (typeof payload.source === 'string') updates.source = payload.source.trim() || null;
  if (payload.account_type === 'unknown' || payload.account_type === 'personal' || payload.account_type === 'commercial') updates.account_type = payload.account_type;
  if (typeof payload.assigned_producer === 'string' || payload.assigned_producer === null) updates.assigned_producer = payload.assigned_producer?.trim() || null;
  if (typeof payload.csr === 'string' || payload.csr === null) updates.csr = payload.csr?.trim() || null;
  if (typeof payload.since_date === 'string' || payload.since_date === null) updates.since_date = payload.since_date;
  if (typeof payload.email_consent === 'boolean') updates.email_consent = payload.email_consent;
  if (typeof payload.sms_consent === 'boolean') updates.sms_consent = payload.sms_consent;
  if (typeof payload.preferred_channel === 'string') updates.preferred_channel = payload.preferred_channel.trim();
  if (Object.prototype.hasOwnProperty.call(payload, 'policy_effective_at')) {
    const policyEffectiveAt = normalizeIsoDate(typeof payload.policy_effective_at === 'string' ? payload.policy_effective_at : null);
    if (payload.policy_effective_at !== null && !policyEffectiveAt) {
      return NextResponse.json({ message: 'Invalid policy_effective_at value.' }, { status: 400 });
    }

    updates.policy_effective_at = policyEffectiveAt;
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'last_viewed_at')) {
    const viewedAt = normalizeIsoDate(typeof payload.last_viewed_at === 'string' ? payload.last_viewed_at : null);
    if (payload.last_viewed_at !== null && !viewedAt) {
      return NextResponse.json({ message: 'Invalid last_viewed_at value.' }, { status: 400 });
    }

    updates.last_viewed_at = viewedAt;
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'last_activity_at')) {
    const activityAt = normalizeIsoDate(typeof payload.last_activity_at === 'string' ? payload.last_activity_at : null);
    if (payload.last_activity_at !== null && !activityAt) {
      return NextResponse.json({ message: 'Invalid last_activity_at value.' }, { status: 400 });
    }

    updates.last_activity_at = activityAt;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ message: 'No update fields were provided.' }, { status: 400 });
  }

  const query = supabase.from('clients').update(updates).eq('id', payload.id);
  if (scope === 'assigned') query.or(mineFilter(session.user.id));
  const updateResult = await query.select(restricted ? BASIC_ACCOUNT_FIELDS : '*').maybeSingle();
  const { data, error } = updateResult;
  if (error) {
    return NextResponse.json({ message: friendlyErrorMessage(error) }, { status: 500 });
  }

  if (!data) return NextResponse.json({ message: 'Account not found.' }, { status: 404 });
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const authError = await requireApiSession(request);
  if (authError) return authError;

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  }

  const payload = (await request.json()) as { id?: string };
  if (!payload.id) {
    return NextResponse.json({ message: 'id is required.' }, { status: 400 });
  }

  const { error } = await supabase.from('clients').delete().eq('id', payload.id);
  if (error) {
    return NextResponse.json({ message: friendlyErrorMessage(error) }, { status: operationErrorStatus(error.code) });
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
