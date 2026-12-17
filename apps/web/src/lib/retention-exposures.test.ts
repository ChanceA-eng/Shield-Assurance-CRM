import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { retentionExposures } from './retention-exposures';
import { retentionOpportunities } from './retention-opportunities';

const now = new Date('2026-07-01T18:00:00Z');
const observation = (date: string, website: string | null, naics: string | null, classification = 'reported') =>
  ({ source_as_of: date, values: { website, naics, classification } });
function client(rows: Array<{ id: string; business_id: string; provider: string; record_id: string; fetched_at: string; observation: unknown }>,
  links = [{ client_id: 'a', business_id: 'b' }]) {
  const requests: string[] = [];
  const db = createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url.pathname);
      const data = url.pathname.endsWith('/business_research_sources') ? [{ provider: 'permitted' }]
        : url.pathname.endsWith('/business_research_links') ? links : rows;
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  });
  return { db, requests };
}
const item = (id: string, source: string, fetched: string, data: unknown) =>
  ({ id, business_id: 'b', provider: source, record_id: 'record', fetched_at: fetched, observation: data });

it('uses only current permitted linked observations for specific business exposure suggestions', async () => {
  const { db } = client([item('1', 'permitted', '2026-06-30', observation('2026-06-30', 'https://business.example', '5412')),
    item('2', 'revoked', '2026-06-30', observation('2026-06-30', 'https://other.example', '5415'))]);
  const { exposures } = await retentionExposures(db, ['a'], true, now);
  expect(exposures.map((entry) => entry.kind).sort()).toEqual(['cyber', 'professional_liability']);
  const policies = [{ id: 'p', client_id: 'a', line_of_business: 'BOP', status: 'active', effective_date: '2026-01-01',
    expiration_date: '2026-12-31', renewal_date: null }];
  const opportunities = retentionOpportunities([{ id: 'a', full_name: 'Business', account_type: 'commercial' }], policies, now, [], exposures);
  expect(opportunities[0].suggestions.map((entry) => entry.type)).toContain('cyber');
  expect(opportunities[0].suggestions.map((entry) => entry.type)).toContain('professional_liability');
  expect(opportunities[0].suggestions.find((entry) => entry.type === 'cyber')?.evidence).toContain('permitted (2026-06-30)');
  const covered = [...policies, { ...policies[0], id: 'c', line_of_business: 'Cyber Liability' },
    { ...policies[0], id: 'e', line_of_business: 'Errors and Omissions' }];
  expect(retentionOpportunities([{ id: 'a', full_name: 'Business', account_type: 'commercial' }], covered, now, [], exposures)[0]
    .suggestions.map((entry) => entry.type)).not.toContain('cyber');
});
it('retains shared-business evidence for every linked accessible account', async () => {
  const { db } = client([item('1', 'permitted', '2026-06-30', observation('2026-06-30', 'https://business.example', null))],
    [{ client_id: 'a', business_id: 'b' }, { client_id: 'c', business_id: 'b' }]);
  const { exposures } = await retentionExposures(db, ['a', 'c'], true, now);
  expect(exposures.map((entry) => entry.client_id).sort()).toEqual(['a', 'c']);
});
it('uses Arizona calendar days for the inclusive freshness boundary', async () => {
  const { db } = client([item('1', 'permitted', '2026-07-01', observation('2026-04-02', 'https://business.example', null))]);
  expect((await retentionExposures(db, ['a'], true, now)).exposures).toHaveLength(1);
  expect((await retentionExposures(db, ['a'], true, new Date('2026-07-02T18:00:00Z'))).exposures).toHaveLength(0);
  const future = client([item('2', 'permitted', '2026-07-01', observation('2026-07-01', 'https://business.example', null))]);
  expect((await retentionExposures(future.db, ['a'], true, new Date('2026-07-01T04:30:00Z'))).exposures).toHaveLength(0);
});
it('ignores stale, inferred or superseded observations and skips research without permission', async () => {
  const { db, requests } = client([
    item('old', 'permitted', '2026-04-01', observation('2026-03-01', 'https://old.example', '5412')),
    item('new', 'permitted', '2026-06-30', observation('2026-06-30', null, '5412', 'mapped')),
  ]);
  expect((await retentionExposures(db, ['a'], true, now)).exposures).toEqual([]);
  requests.length = 0;
  expect((await retentionExposures(db, ['a'], false, now)).exposures).toEqual([]);
  expect(requests).toHaveLength(0);
});
it('does not infer professional services from conflicting reported industries', async () => {
  const first = item('one', 'permitted', '2026-06-30', observation('2026-06-30', null, '5412'));
  const second = { ...item('two', 'permitted', '2026-06-30', observation('2026-06-30', null, '7225')), record_id: 'other' };
  const { db } = client([first, second]);
  expect((await retentionExposures(db, ['a'], true, now)).exposures).toEqual([]);
});
