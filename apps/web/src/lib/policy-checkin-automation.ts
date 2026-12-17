import type { SupabaseClient } from '@supabase/supabase-js';
import { agencyDateTimeInput, agencyInputToIso } from './agency-time';
import { getAgencyTimeZone } from './automation-settings';
import { CHECKIN_ACTIVE_POLICY_STATUSES, currentPolicyCheckin } from './policy-checkin-schedule';
import { validatePolicyCheckinSettings } from './policy-checkin-settings';

interface CheckinPolicy {
  id: string;
  client_id: string | null;
  account_id: string | null;
  effective_date: string | null;
  renewal_date: string | null;
  expiration_date: string | null;
}

export async function runPolicyCheckins(db: SupabaseClient, now = new Date(),
  batch?: { limit: number; after: string | null; afterAccount: string | null }): Promise<Record<string, unknown>> {
  const saved = await db.from('policy_checkin_settings').select('enabled,personal,commercial,revision').eq('id', 1).single();
  if (saved.error) throw new Error(`Check-in settings: ${saved.error.message}`);
  const { revision, ...raw } = saved.data;
  if (!Number.isInteger(revision) || revision < 1) throw new Error('The saved check-in revision is invalid.');
  const settings = validatePolicyCheckinSettings(raw);
  const result = { policies: 0, tasks_created: 0, checkpoints_created: 0, needs_review: 0, superseded: 0 };
  if (!settings.enabled) return { ...result, disabled: true, ...(batch ? { next_cursor: null, next_reconcile_cursor: null } : {}) };
  const timeZone = await getAgencyTimeZone(db);
  const today = agencyDateTimeInput(now, timeZone).slice(0, 10);
  if (!today) throw new Error('The current agency date is invalid.');
  let groups = db.from('policy_checkin_groups').select('account_id').eq('active', true);
  if (batch?.afterAccount) groups = groups.gt('account_id', batch.afterAccount);
  const groupAccounts: string[] = [];
  for (let offset = 0; ; offset += 500) {
    const response = await groups.order('account_id').range(offset, offset + (batch?.limit ?? 500) - 1)
      .returns<Array<{ account_id: string }>>();
    if (response.error) throw new Error(`Open policy check-ins: ${response.error.message}`);
    groupAccounts.push(...response.data.map((group) => group.account_id));
    if (batch || response.data.length < 500) break;
  }
  for (const account of groupAccounts) {
    const reconciled = await db.rpc('reconcile_policy_checkin', { p_account: account, p_today: today });
    if (reconciled.error) throw new Error(`Check-in reconciliation ${account}: ${reconciled.error.message}`);
    if (!reconciled.data || typeof reconciled.data.superseded !== 'number'
      || !Number.isInteger(reconciled.data.superseded)) throw new Error('The check-in reconciliation could not be verified.');
    result.superseded += reconciled.data.superseded;
  }
  let query = db.from('policies').select('id,client_id,account_id,effective_date,renewal_date,expiration_date')
    .in('status', [...CHECKIN_ACTIVE_POLICY_STATUSES]);
  if (batch?.after) query = query.gt('id', batch.after);
  const policies: CheckinPolicy[] = [];
  for (let offset = 0; ; offset += 500) {
    const response = await query.order('id').range(offset, offset + (batch?.limit ?? 500) - 1).returns<CheckinPolicy[]>();
    if (response.error) throw new Error(`Check-in policies: ${response.error.message}`);
    policies.push(...response.data);
    if (batch || response.data.length < 500) break;
  }
  const ids = [...new Set(policies.flatMap((policy) => {
    const id = policy.client_id ?? policy.account_id;
    return id ? [id] : [];
  }))];
  const accountTypes = new Map<string, string | null>();
  for (let start = 0; start < ids.length; start += 100) {
    const accounts = await db.from('clients').select('id,account_type').in('id', ids.slice(start, start + 100))
      .returns<Array<{ id: string; account_type: string | null }>>();
    if (accounts.error) throw new Error(`Check-in accounts: ${accounts.error.message}`);
    for (const account of accounts.data) accountTypes.set(account.id, account.account_type);
  }
  for (const policy of policies) {
    const accountId = policy.client_id ?? policy.account_id;
    const type = accountId ? accountTypes.get(accountId) : null;
    if (!accountId || (type !== 'personal' && type !== 'commercial')) { result.needs_review += 1; continue; }
    const schedule = settings[type];
    const end = policy.renewal_date ?? policy.expiration_date;
    const checkin = currentPolicyCheckin(policy.effective_date, end,
      schedule.map((item) => ({ id: item.id, daysBeforeRenewal: item.days_before })), now, timeZone);
    if (checkin.status === 'invalid_dates') { result.needs_review += 1; continue; }
    if (checkin.status !== 'due') continue;
    const dueAt = agencyInputToIso(`${checkin.due.date}T09:00`, timeZone);
    if (!dueAt) throw new Error('The check-in due time could not be calculated.');
    const checkpoints = checkin.due.checkpoints.map((id) => {
      const item = schedule.find((entry) => entry.id === id);
      if (!item) throw new Error('The check-in checkpoint could not be found.');
      return { key: item.id, purpose: item.purpose, date: checkin.due.date, due_at: dueAt };
    });
    const savedCheckin = await db.rpc('queue_policy_checkins', {
      p_account: accountId, p_policy: policy.id, p_start: policy.effective_date, p_end: end,
      p_today: today, p_checkpoints: checkpoints, p_settings_revision: revision,
    });
    if (savedCheckin.error) throw new Error(`Policy check-in ${policy.id}: ${savedCheckin.error.message}`);
    if (!savedCheckin.data || typeof savedCheckin.data.task_created !== 'boolean'
      || typeof savedCheckin.data.items_created !== 'number' || !Number.isInteger(savedCheckin.data.items_created)) {
      throw new Error('The saved policy check-in could not be verified.');
    }
    result.policies += 1;
    result.tasks_created += savedCheckin.data.task_created ? 1 : 0;
    result.checkpoints_created += savedCheckin.data.items_created;
  }
  return { ...result, ...(batch ? {
    next_cursor: policies.length === batch.limit ? policies[policies.length - 1].id : null,
    next_reconcile_cursor: groupAccounts.length === batch.limit ? groupAccounts[groupAccounts.length - 1] : null,
  } : {}) };
}
