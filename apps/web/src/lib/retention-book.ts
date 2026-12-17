import type { SupabaseClient } from '@supabase/supabase-js';
import { mineFilter } from './record-owners';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';
import { isRecord } from './workspace-validation';
import type { RetentionAccount, RetentionAsset, RetentionDecision, RetentionPolicy } from './retention-opportunities';

export async function retentionBook(db: SupabaseClient, scope: 'agency' | 'assigned', actor: string, search = '', accountId?: string, accountIds?: string[]) {
  const accounts: RetentionAccount[] = [];
  const accountBatches: Array<string[] | null> = accountIds === undefined ? [null]
    : Array.from({ length: Math.ceil(accountIds.length / 100) }, (_, index) => accountIds.slice(index * 100, index * 100 + 100));
  for (const batch of accountBatches) {
    for (let offset = 0; ; offset += 500) {
      let query = db.from('clients').select('id,full_name,account_type,agent_user_id,csr_user_id,intake_details').order('id').range(offset, offset + 499);
      if (scope === 'assigned') query = query.or(mineFilter(actor));
      if (accountId) query = query.eq('id', accountId);
      if (batch) query = query.in('id', batch);
      if (search) query = query.ilike('full_name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
      const result = await query.returns<RetentionAccount[]>();
      if (result.error) throw databaseError(result.error);
      accounts.push(...result.data);
      if (result.data.length < 500) break;
    }
  }
  const policies: RetentionPolicy[] = [];
  const assets: RetentionAsset[] = [];
  for (let start = 0; start < accounts.length; start += 100) {
    const ids = accounts.slice(start, start + 100).map((account) => account.id);
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('policies').select('id,client_id,account_id,line_of_business,status,effective_date,expiration_date,renewal_date')
        .in('client_id', ids).order('id').range(offset, offset + 499).returns<RetentionPolicy[]>();
      if (result.error) throw databaseError(result.error);
      if (result.data.some((item) => item.account_id && item.account_id !== item.client_id)) {
        throw new WorkspaceError('A policy has conflicting account links. Correct the policy record before using Retention.', 409);
      }
      policies.push(...result.data);
      if (result.data.length < 500) break;
    }
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('client_assets').select('id,client_id,asset_type,updated_at,metadata')
        .in('client_id', ids).is('archived_at', null).order('id').range(offset, offset + 499)
        .returns<Array<RetentionAsset & { metadata: unknown }>>();
      if (result.error) throw databaseError(result.error);
      assets.push(...result.data.map((asset) => ({
        ...asset, details: isRecord(asset.metadata) ? asset.metadata.details : undefined,
      })));
      if (result.data.length < 500) break;
    }
  }
  return { accounts, policies, assets };
}

export async function retentionDecisions(db: SupabaseClient, accountIds: string[]): Promise<{ decisions: RetentionDecision[]; warning: string | null }> {
  const decisions: RetentionDecision[] = [];
  for (let start = 0; start < accountIds.length; start += 100) {
    const ids = accountIds.slice(start, start + 100);
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('retention_opportunity_decisions')
        .select('account_id,suggestion_type,evidence_key,disposition,notes,assigned_to,revision')
        .in('account_id', ids).order('id').range(offset, offset + 499).returns<RetentionDecision[]>();
      if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
        return { decisions: [], warning: 'Opportunity decisions are unavailable. Apply migration 20261211140000_retention_center.' };
      }
      if (result.error) throw databaseError(result.error);
      decisions.push(...result.data);
      if (result.data.length < 500) break;
    }
  }
  return { decisions, warning: null };
}
