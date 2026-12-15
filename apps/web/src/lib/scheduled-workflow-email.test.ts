import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { WorkspaceError } from './record-scope';
import { processScheduledWorkflowEmails } from './scheduled-workflow-email';
import { sendWebsiteWorkflowEmail } from './website-workflow-email';

vi.mock('./website-workflow-email', () => ({ sendWebsiteWorkflowEmail: vi.fn() }));
const id = 'e9c01a31-1e57-4a26-b3d4-65e5a7b1f88a';
const definition = { schema_version: 1, name: 'Holiday', event: 'schedule.annual', active: true,
  conditions: { sources: [], stages: [], statuses: [], lines: [], assignee: null },
  action: { type: 'send_scheduled_email', content: 'holiday:latest', delay_minutes: 0, priority: 'medium', assignee: null },
  schedule: { date: '12-25', time: '09:00' } };
let jobs: unknown[];
let writes: Array<Record<string, unknown>>;
let emitted: unknown;
let failWrite: boolean;
let claimCount: number;
const db = () => createClient('https://db.example.invalid', 'test-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => {
    const path = new URL(String(input)).pathname.split('/').pop();
    if (path === 'emit_scheduled_email_events') return Response.json(emitted);
    if (path === 'claim_scheduled_email_workflow') { claimCount++; return Response.json(jobs.shift() ?? null); }
    if (path === 'workflow_executions') {
      writes.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return failWrite ? Response.json({ message: 'Save unavailable' }, { status: 500 }) : Response.json({ id });
    }
    return Response.json({ message: 'Unexpected request' }, { status: 500 });
  } },
});
const job = { id, definition, target_type: 'client', target_id: id, email: 'person@example.invalid' };
beforeEach(() => {
  vi.clearAllMocks(); jobs = []; writes = []; emitted = { started: 0, expired_jobs: 0, uncertain_jobs: 0 }; failWrite = false; claimCount = 0;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(sendWebsiteWorkflowEmail).mockResolvedValue({ provider_id: 'accepted', communication_id: id });
});
describe('scheduled email processing', () => {
  it('sends claimed client and lead jobs and records each result', async () => {
    jobs = [job, { ...job, target_type: 'lead' }];
    expect(await processScheduledWorkflowEmails(db())).toEqual({ succeeded: 2, skipped: 0, failed: 0 });
    expect(sendWebsiteWorkflowEmail).toHaveBeenNthCalledWith(1, expect.anything(),
      expect.objectContaining({ clientId: id, checkScheduledRule: true, template: 'holiday:latest' }));
    expect(sendWebsiteWorkflowEmail).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ leadId: id }));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ status: 'succeeded', result: { provider_id: 'accepted' } });
  });
  it('records a permission refusal and an expired campaign without sending', async () => {
    jobs = [job, { id, skipped: true }]; emitted = { started: 0, expired_jobs: 2, uncertain_jobs: 1 };
    vi.mocked(sendWebsiteWorkflowEmail).mockRejectedValue(new WorkspaceError('Permission revoked', 403));
    expect(await processScheduledWorkflowEmails(db())).toEqual({ succeeded: 0, skipped: 2, failed: 3 });
    expect(writes[0]).toMatchObject({ status: 'skipped', error: 'Permission revoked' });
  });
  it('stops without claiming or sending again if result persistence fails after provider acceptance', async () => {
    jobs = [job, job]; failWrite = true;
    await expect(processScheduledWorkflowEmails(db())).rejects.toThrow('do not resend');
    expect(sendWebsiteWorkflowEmail).toHaveBeenCalledTimes(1);
    expect(claimCount).toBe(1);
  });
  it('bounds each heartbeat to ten claims and rejects malformed emission results', async () => {
    jobs = Array.from({ length: 11 }, () => ({ id, skipped: true }));
    expect((await processScheduledWorkflowEmails(db())).skipped).toBe(10);
    expect(claimCount).toBe(10);
    emitted = { started: 1 };
    await expect(processScheduledWorkflowEmails(db())).rejects.toThrow('counts');
  });
});
