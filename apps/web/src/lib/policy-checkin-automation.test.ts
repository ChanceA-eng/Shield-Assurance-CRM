import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { runPolicyCheckins } from './policy-checkin-automation';

const personal = [90, 45, 20, 10].map((days) => ({
  id: `personal-${days}`, days_before: days, purpose: `Personal ${days}`,
}));
const commercial = [
  { id: 'commercial-midterm', days_before: 'midterm', purpose: 'Business changes' },
  ...[120, 90, 60, 30].map((days) => ({ id: `commercial-${days}`, days_before: days, purpose: `Business ${days}` })),
];
const account = '11111111-1111-4111-8111-111111111111';
const policy = '22222222-2222-4222-8222-222222222222';
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

describe('policy check-in automation', () => {
  it('does nothing while disabled', async () => {
    const calls: string[] = [];
    const db = createClient('https://example.supabase.co', 'test-key', {
      global: { fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        calls.push(path);
        return json({ enabled: false, personal, commercial, revision: 1 });
      } },
    });
    expect(await runPolicyCheckins(db, new Date('2026-06-15T18:00:00Z'))).toMatchObject({ disabled: true, tasks_created: 0 });
    expect(calls).toHaveLength(1);
  });

  it('queues the latest reached checkpoint in the agency calendar and reports incomplete profiles', async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> | null }> = [];
    const db = createClient('https://example.supabase.co', 'test-key', {
      global: { fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
        calls.push({ path, body });
        if (path.endsWith('/policy_checkin_settings')) return json({ enabled: true, personal, commercial, revision: 4 });
        if (path.endsWith('/outreach_settings')) return json({ timezone: 'America/Phoenix' });
        if (path.endsWith('/policy_checkin_groups')) return json([{ account_id: account }]);
        if (path.endsWith('/reconcile_policy_checkin')) return json({ superseded: 0, closed: false });
        if (path.endsWith('/policies')) return json([
          { id: policy, client_id: account, account_id: account, effective_date: '2026-01-01', renewal_date: '2026-06-30', expiration_date: '2026-06-30' },
          { id: '33333333-3333-4333-8333-333333333333', client_id: null, account_id: null,
            effective_date: null, renewal_date: '2026-06-30', expiration_date: '2026-06-30' },
        ]);
        if (path.endsWith('/clients')) return json([{ id: account, account_type: 'personal' }]);
        if (path.endsWith('/queue_policy_checkins')) return json({ task_created: true, items_created: 1 });
        return new Response('Unexpected request', { status: 500 });
      } },
    });
    const result = await runPolicyCheckins(db, new Date('2026-06-15T18:00:00Z'));
    expect(result).toMatchObject({ tasks_created: 1, checkpoints_created: 1, needs_review: 1 });
    expect(calls.find((call) => call.path.endsWith('/queue_policy_checkins'))?.body).toMatchObject({
      p_policy: policy, p_settings_revision: 4, p_today: '2026-06-15',
      p_checkpoints: [{ key: 'personal-20', purpose: 'Personal 20', date: '2026-06-10', due_at: '2026-06-10T16:00:00.000Z' }],
    });
  });
});
