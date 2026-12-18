import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { loadRadarTasks } from './dashboard-radar-tasks';

describe('personal dashboard task data', () => {
  it('counts all pages and keeps overdue and today disjoint', async () => {
    const offsets: number[] = [];
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      id: String(index), status: 'open', due_date: '2026-12-17T18:59:59Z', completed_at: null,
      related_type: 'lead', action_category: null, renewal_policy_id: null,
    }));
    const db = createClient('https://example.supabase.co', 'test-key', { auth: { persistSession: false }, global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/rest/v1/rpc/dashboard_personal_tasks');
        const offset = Number(url.searchParams.get('offset'));
        offsets.push(offset);
        return Response.json(rows.slice(offset, offset + 1000));
      },
    } });
    const summary = await loadRadarTasks(db, 'actor', 'agent', new Date('2026-12-17T19:00:00Z'), 'America/Phoenix');
    expect(summary.counts.overdue.leads).toBe(1001);
    expect(summary.counts.today.leads).toBe(0);
    expect(offsets).toEqual([0, 1000]);
  });

  it('surfaces database errors instead of showing an empty queue', async () => {
    const db = createClient('https://example.supabase.co', 'test-key', { auth: { persistSession: false }, global: {
      fetch: async () => Response.json({ code: 'XX000', message: 'Task lookup failed' }, { status: 500 }),
    } });
    await expect(loadRadarTasks(db, 'actor', 'agent', new Date(), 'America/Phoenix')).rejects.toThrow();
  });
});
