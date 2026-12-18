import { describe, expect, it } from 'vitest';
import { leadResearchFacts } from './lead-research-facts';

describe('grounded lead research', () => {
  const observation = { source: 'fmcsa_census', record_id: '123', source_as_of: '2026-12-01' };
  const profile = { business: { observations: [observation] }, job: { result: {
    insights: [
      { kind: 'fact', text: 'Reported power units: 3.', sources: ['fmcsa_census:123'] },
      { kind: 'question', text: 'Confirm coverage.', sources: ['fmcsa_census:123'] },
      { kind: 'fact', text: 'Unmatched source.', sources: ['unknown:1'] },
    ],
    context: [
      { label: 'Operating status (reported)', value: 'Active', url: 'https://example.invalid/record', fetched_at: '2026-12-17' },
      { label: 'Invalid source', value: 'Ignore', url: 'javascript:alert(1)' },
    ],
  } } };
  it('only exposes facts supported by retained evidence or a valid source', () => {
    expect(leadResearchFacts(profile)).toEqual([
      { label: 'Reported research', value: 'Reported power units: 3.', source: 'DOT registration', reportedOn: '2026-12-01' },
      { label: 'Operating status (reported)', value: 'Active', source: 'https://example.invalid/record', reportedOn: '2026-12-17' },
    ]);
  });
  it('does not use unrelated account-branch fallback or fabricate findings', () => {
    expect(leadResearchFacts({ ...profile, branches: [{ id: 'other' }] })).toEqual([]);
    expect(leadResearchFacts({ business: null, job: null })).toEqual([]);
    expect(leadResearchFacts({ business: { observations: [] }, job: { result: null } })).toEqual([]);
  });
  it('surfaces malformed research rather than silently treating it as empty', () => {
    expect(() => leadResearchFacts({ business: {}, job: null })).toThrow('could not be verified');
  });
});
