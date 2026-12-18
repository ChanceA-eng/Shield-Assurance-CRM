import { describe, expect, it } from 'vitest';
import { leadHasCommercialContext } from './lead-commercial-context';

describe('commercial-only lead tools', () => {
  it('respects current personal submissions over stale commercial labels', () => {
    expect(leadHasCommercialContext('Commercial', { profile: { kind: 'commercial' },
      insurance_line: 'Commercial', metadata: { personalReview: { coverage: 'both' } } })).toBe(false);
    expect(leadHasCommercialContext('Commercial', { agent_intake: { kind: 'personal', answers: {} } })).toBe(false);
    expect(leadHasCommercialContext('Commercial', { profile: { kind: 'personal_auto' } })).toBe(false);
  });
  it('shows tools for commercial and mixed requests, not unknown leads', () => {
    expect(leadHasCommercialContext(null, { profile: { kind: 'commercial' } })).toBe(true);
    expect(leadHasCommercialContext(null, { agent_intake: { kind: 'commercial' } })).toBe(true);
    expect(leadHasCommercialContext(null, { metadata: { assets: { bundleSelections: ['commercial_auto'] } } })).toBe(true);
    expect(leadHasCommercialContext(null, { metadata: { personalReview: { coverage: 'home' },
      businessReview: { businessName: 'Example bakery' } } })).toBe(true);
    expect(leadHasCommercialContext('General', { profile: { kind: 'generic' } })).toBe(false);
  });
});
