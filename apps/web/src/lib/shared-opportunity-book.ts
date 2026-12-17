import type { SupabaseClient } from '@supabase/supabase-js';
import { leadOpportunityBook, leadOpportunityDecisions } from './lead-opportunity-book';
import { applyLeadDecisions, leadOpportunities, type LeadDisposition } from './lead-opportunities';
import { retentionBook, retentionDecisions } from './retention-book';
import { retentionWriteScope } from './retention-access';
import { applyRetentionDecisions, retentionOpportunities } from './retention-opportunities';
import { isAssignedTo } from './record-owners';
import { sharedOpportunityMatches, type SharedOpportunityMatch } from './shared-opportunity-matches';
import { staffRecordScope } from './staff-records';
import { hasTeamPermission, type RequestAccess } from './team-request-access';
import { databaseError } from './workspace-api';

export interface SharedOpportunityDecision {
  lead_id: string;
  account_id: string;
  lead_type: SharedOpportunityMatch['leadType'];
  account_type: SharedOpportunityMatch['accountType'];
  lead_evidence: string;
  account_evidence: string;
  lead_revision: number | null;
  account_revision: number | null;
  disposition: LeadDisposition;
  notes: string;
  revision: number;
  updated_by: string;
  invalidated_by_merge_at?: string | null;
}

export interface SharedOpportunity {
  match: SharedOpportunityMatch;
  leadRevision: number | null;
  accountRevision: number | null;
  decision: SharedOpportunityDecision | null;
  revision: number | null;
  conflict: boolean;
  supersedesLocal: boolean;
  canEdit: boolean;
}

export async function sharedOpportunityBook(db: SupabaseClient, actor: string, access: RequestAccess | undefined,
  accountIds: string[], now = new Date()): Promise<{ items: SharedOpportunity[]; warning: string | null }> {
  const leadScope = staffRecordScope(access, 'leads');
  const policyScope = staffRecordScope(access, 'policies');
  const ids = [...new Set(accountIds)];
  if (!leadScope || !policyScope || !ids.length) return { items: [], warning: null };
  const accounts = await retentionBook(db, policyScope, actor, '', undefined, ids);
  const visibleIds = accounts.accounts.map((account) => account.id);
  if (!visibleIds.length) return { items: [], warning: null };
  const leads = await leadOpportunityBook(db, actor, access, leadScope, 'all', '', 'all', undefined, visibleIds);
  if (!leads.leads.length) return { items: [], warning: null };
  const leadDecisions = await leadOpportunityDecisions(db, leads.leads.map((lead) => lead.id));
  const accountDecisions = await retentionDecisions(db, visibleIds);
  if (leadDecisions.warning || accountDecisions.warning) return { items: [], warning: leadDecisions.warning ?? accountDecisions.warning };
  const leadItems = applyLeadDecisions(leadOpportunities(leads.leads, leads.assets, now), leadDecisions.decisions, true);
  const accountItems = applyRetentionDecisions(retentionOpportunities(accounts.accounts, accounts.policies, now, accounts.assets), accountDecisions.decisions);
  const matches = sharedOpportunityMatches(leads.leads, leadItems, leads.assets, accountItems, accounts.assets);
  if (!matches.length) return { items: [], warning: null };
  const decisions: SharedOpportunityDecision[] = [];
  const accountWriteScope = await retentionWriteScope(db, actor, access);
  const leadEditAgency = hasTeamPermission(access, 'leads.edit');
  const leadEditAssigned = hasTeamPermission(access, 'leads.edit', 'assigned');
  const leadIds = [...new Set(matches.map((match) => match.leadId))];
  for (let start = 0; start < leadIds.length; start += 100) {
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('shared_opportunity_decisions')
        .select('lead_id,account_id,lead_type,account_type,lead_evidence,account_evidence,lead_revision,account_revision,disposition,notes,revision,updated_by,invalidated_by_merge_at')
        .in('lead_id', leadIds.slice(start, start + 100)).order('id').range(offset, offset + 499).returns<SharedOpportunityDecision[]>();
      if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
        return { items: [], warning: 'Shared decisions are unavailable. Apply the shared opportunity decisions migration.' };
      }
      if (result.error) throw databaseError(result.error);
      decisions.push(...result.data);
      if (result.data.length < 500) break;
    }
  }
  const items = matches.map((match): SharedOpportunity => {
    const leadRevision = leadItems.find((item) => item.lead_id === match.leadId)?.suggestions
      .find((item) => item.type === match.leadType)?.decision_revision ?? null;
    const accountRevision = accountItems.find((item) => item.account_id === match.accountId)?.suggestions
      .find((item) => item.type === match.accountType)?.decision_revision ?? null;
    const stored = decisions.find((item) => item.lead_id === match.leadId && item.lead_type === match.leadType);
    const lead = leads.leads.find((item) => item.id === match.leadId);
    const account = accounts.accounts.find((item) => item.id === match.accountId);
    const canEdit = !!lead && !!account && (leadEditAgency || leadEditAssigned && isAssignedTo(lead, actor))
      && !!accountWriteScope && (accountWriteScope === 'agency' || isAssignedTo(account, actor));
    const conflict = !!stored && (stored.account_id !== match.accountId || stored.account_type !== match.accountType
      || stored.lead_revision !== leadRevision || stored.account_revision !== accountRevision);
    const current = !!stored && !conflict && !stored.invalidated_by_merge_at
      && stored.lead_evidence === match.leadEvidence && stored.account_evidence === match.accountEvidence;
    return { match, leadRevision, accountRevision, decision: current ? stored : null, revision: stored?.revision ?? null,
      conflict, supersedesLocal: !!stored && !conflict, canEdit };
  });
  return { items, warning: null };
}
