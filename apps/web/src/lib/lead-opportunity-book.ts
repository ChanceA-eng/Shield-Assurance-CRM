import type { SupabaseClient } from '@supabase/supabase-js';
import { ACTIVE_LEAD_STATUSES, isProspectSource } from './lead-pipeline';
import type { LeadOpportunityAsset, LeadOpportunityDecision, OpportunityLead } from './lead-opportunities';
import { mineFilter, type OwnerScope } from './record-owners';
import { staffRecordScope } from './staff-records';
import type { RequestAccess } from './team-request-access';
import { databaseError } from './workspace-api';
import { isRecord } from './workspace-validation';

export async function leadOpportunityBook(db: SupabaseClient, actor: string, access: RequestAccess | undefined,
  scope: 'agency' | 'assigned', owner: OwnerScope, search: string, audience: string, leadId?: string, filterAccountIds?: string[]) {
  const leads: OpportunityLead[] = [];
  const accountBatches: Array<string[] | null> = filterAccountIds === undefined ? [null]
    : Array.from({ length: Math.ceil(filterAccountIds.length / 100) }, (_, index) => filterAccountIds.slice(index * 100, index * 100 + 100));
  for (const batch of accountBatches) {
    for (let offset = 0; ; offset += 500) {
      let query = db.from('leads').select('id,full_name,account_id,primary_coverage,line_of_business,source,form_payload,agent_user_id,csr_user_id,industry,est_employees')
        .in('status', [...ACTIVE_LEAD_STATUSES]).is('archived_at', null).order('id').range(offset, offset + 499);
      if (scope === 'assigned' || owner === 'mine') query = query.or(mineFilter(actor));
      if (owner === 'unassigned') query = query.is('agent_user_id', null);
      if (leadId) query = query.eq('id', leadId);
      if (batch) query = query.in('account_id', batch);
      if (search) query = query.ilike('full_name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
      const response = await query.returns<OpportunityLead[]>();
      if (response.error) throw databaseError(response.error);
      leads.push(...response.data);
      if (response.data.length < 500) break;
    }
  }
  const filtered = leads.filter((lead) => {
    const prospect = isProspectSource(lead.source);
    return audience === 'all' || (audience === 'prospects' ? prospect : !prospect);
  });
  const accountScope = staffRecordScope(access, 'accounts');
  const accountIds = [...new Set(filtered.flatMap((lead) => lead.account_id ? [lead.account_id] : []))];
  const visibleAccounts = new Map<string, string>();
  if (accountScope) {
    for (let start = 0; start < accountIds.length; start += 100) {
      let query = db.from('clients').select('id,full_name').in('id', accountIds.slice(start, start + 100));
      if (accountScope === 'assigned') query = query.or(mineFilter(actor));
      const response = await query.returns<Array<{ id: string; full_name: string }>>();
      if (response.error) throw databaseError(response.error);
      for (const account of response.data) visibleAccounts.set(account.id, account.full_name);
    }
  }
  const accountsByLead = new Map(filtered.map((lead) => [lead.id, lead.account_id]));
  const assets: LeadOpportunityAsset[] = [];
  for (let start = 0; start < filtered.length; start += 100) {
    const ids = filtered.slice(start, start + 100).map((lead) => lead.id);
    for (let offset = 0; ; offset += 500) {
      const response = await db.from('client_assets').select('id,lead_id,client_id,asset_type,metadata')
        .in('lead_id', ids).is('archived_at', null).order('id').range(offset, offset + 499)
        .returns<Array<LeadOpportunityAsset & { metadata?: unknown }>>();
      if (response.error) throw databaseError(response.error);
      assets.push(...response.data.filter((asset) => {
        const accountId = asset.lead_id ? accountsByLead.get(asset.lead_id) : null;
        if (accountId && !visibleAccounts.has(accountId)) return false;
        return !asset.client_id || asset.client_id === accountId && visibleAccounts.has(asset.client_id);
      }).map((asset) => ({ ...asset, details: isRecord(asset.metadata) ? asset.metadata.details : undefined })));
      if (response.data.length < 500) break;
    }
  }
  const leadsByAccount = new Map<string, string[]>();
  for (const lead of filtered) {
    if (!lead.account_id || !visibleAccounts.has(lead.account_id)) continue;
    const ids = leadsByAccount.get(lead.account_id) ?? [];
    ids.push(lead.id);
    leadsByAccount.set(lead.account_id, ids);
  }
  const knownAssets = new Set(assets.map((asset) => `${asset.lead_id}:${asset.id}`));
  const accessibleIds = [...leadsByAccount.keys()];
  for (let start = 0; start < accessibleIds.length; start += 100) {
    for (let offset = 0; ; offset += 500) {
      const response = await db.from('client_assets').select('id,lead_id,client_id,asset_type,metadata')
        .in('client_id', accessibleIds.slice(start, start + 100)).is('archived_at', null)
        .order('id').range(offset, offset + 499)
        .returns<Array<LeadOpportunityAsset & { id: string; client_id: string; metadata?: unknown }>>();
      if (response.error) throw databaseError(response.error);
      for (const asset of response.data) {
        for (const leadId of leadsByAccount.get(asset.client_id) ?? []) {
          const key = `${leadId}:${asset.id}`;
          if (knownAssets.has(key)) continue;
          knownAssets.add(key);
          assets.push({ ...asset, lead_id: leadId, source: 'account', details: isRecord(asset.metadata) ? asset.metadata.details : undefined });
        }
      }
      if (response.data.length < 500) break;
    }
  }
  return { leads: filtered, assets, visibleAccounts, linkedAccountAssetsLimited: accountIds.some((id) => !visibleAccounts.has(id)) };
}

export async function leadOpportunityDecisions(db: SupabaseClient, ids: string[]): Promise<{
  decisions: LeadOpportunityDecision[]; warning: string | null;
}> {
  const decisions: LeadOpportunityDecision[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('lead_opportunity_decisions').select('lead_id,suggestion_type,evidence_key,disposition,notes,revision,invalidated_by_merge_at')
        .in('lead_id', ids.slice(start, start + 100)).order('id').range(offset, offset + 499).returns<LeadOpportunityDecision[]>();
      if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
        return { decisions: [], warning: 'Lead decisions are unavailable. Apply the lead opportunity decisions migration.' };
      }
      if (result.error) throw databaseError(result.error);
      decisions.push(...result.data);
      if (result.data.length < 500) break;
    }
  }
  return { decisions, warning: null };
}
