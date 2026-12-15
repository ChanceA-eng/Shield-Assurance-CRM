import { validateWorkflowDefinition } from '@crm/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isRecord, isUuid } from './workspace-validation';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';
import { sendWebsiteWorkflowEmail } from './website-workflow-email';

export async function processScheduledWorkflowEmails(db: SupabaseClient): Promise<{ succeeded: number; skipped: number; failed: number }> {
  const counts = { succeeded: 0, skipped: 0, failed: 0 };
  const emitted = await db.rpc('emit_scheduled_email_events');
  if (emitted.error) {
    if (emitted.error.code === 'PGRST202') {
      console.error('[workflow/schema] Apply migration 20261211120000_scheduled_email_workflows before enabling scheduled emails.');
      return { ...counts, failed: 1 };
    }
    throw databaseError(emitted.error);
  }
  if (!isRecord(emitted.data) || typeof emitted.data.started !== 'number' || !Number.isSafeInteger(emitted.data.started)
    || emitted.data.started < 0 || typeof emitted.data.expired_jobs !== 'number'
    || !Number.isSafeInteger(emitted.data.expired_jobs) || emitted.data.expired_jobs < 0
    || typeof emitted.data.uncertain_jobs !== 'number' || !Number.isSafeInteger(emitted.data.uncertain_jobs)
    || emitted.data.uncertain_jobs < 0) {
    throw new Error('Scheduled workflow processing counts could not be verified.');
  }
  if (emitted.data.expired_jobs) {
    counts.failed += emitted.data.expired_jobs;
    console.error(`[workflow/scheduled-email] ${emitted.data.expired_jobs} queued emails expired after scheduler downtime.`);
  }
  if (emitted.data.uncertain_jobs) {
    counts.failed += emitted.data.uncertain_jobs;
    console.error(`[workflow/scheduled-email] ${emitted.data.uncertain_jobs} interrupted emails require delivery review before retrying.`);
  }
  const deadline = Date.now() + 35000;
  for (let index = 0; index < 10 && Date.now() < deadline; index++) {
    const claimed = await db.rpc('claim_scheduled_email_workflow');
    if (claimed.error) throw databaseError(claimed.error);
    if (claimed.data === null) break;
    if (!isRecord(claimed.data) || !isUuid(claimed.data.id)) throw new Error('Scheduled email claim is invalid. Investigate before retrying.');
    const job = claimed.data;
    const jobId = claimed.data.id;
    if (job.skipped === true) { counts.skipped++; continue; }
    let status: 'succeeded' | 'skipped' | 'failed' = 'succeeded';
    let error: string | null = null;
    let result: Record<string, unknown> = {};
    try {
      const definition = validateWorkflowDefinition(job.definition);
      if (definition.action.type !== 'send_scheduled_email' || !isUuid(job.target_id)
        || (job.target_type !== 'lead' && job.target_type !== 'client')
        || typeof job.email !== 'string' || job.email !== job.email.trim().toLowerCase()) {
        throw new Error('Scheduled email claim lacks a verified contact and recipient.');
      }
      const target = job.target_type === 'lead' ? { leadId: job.target_id } : { clientId: job.target_id };
      result = await sendWebsiteWorkflowEmail(db, { ...target, id: jobId, email: job.email,
        template: definition.action.content, checkScheduledRule: true });
    } catch (failure) {
      status = failure instanceof WorkspaceError && failure.status < 500 ? 'skipped' : 'failed';
      error = failure instanceof Error ? failure.message : 'Scheduled email failed. Check delivery history before retrying.';
      console.error('[workflow/scheduled-email]', error);
    }
    const recorded = await db.from('workflow_executions').update({ status, result, error, finished_at: new Date().toISOString() })
      .eq('id', jobId).eq('status', 'running').select('id').single();
    if (recorded.error || recorded.data?.id !== jobId) {
      throw new Error(`The scheduled email result could not be recorded. Check delivery history; do not resend: ${recorded.error?.message ?? 'no verified result returned'}.`);
    }
    counts[status]++;
  }
  return counts;
}
