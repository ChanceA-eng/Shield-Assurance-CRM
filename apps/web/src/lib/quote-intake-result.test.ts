import { describe, expect, it } from 'vitest';
import { makeQuoteIntakeSource, reconcileQuoteAccount } from './quote-intake-result';
import type { IntakePage } from './policy-document-intake';

const source = (extra: string): ReturnType<typeof makeQuoteIntakeSource> => {
  const page: IntakePage = { page: 1, method: 'text', confidence: null, text: [
    'INSURANCE QUOTE', 'Named Insured: Synthetic LLC', 'Carrier: Example Mutual',
    'Line of Business: Homeowners', extra,
  ].join('\n') };
  return makeQuoteIntakeSource('synthetic.txt', [page]);
};

describe('quote draft safety', () => {
  it('creates only a draft and refuses to attach it to a different account', () => {
    const result = source('Total Quote Premium: $1,200');
    expect(result.quote?.status).toBe('draft');
    reconcileQuoteAccount(result, 'Other LLC');
    expect(result.quote).toBeNull();
    expect(result.quote_id).toBeNull();
  });

  it('leaves component premiums and multiple options for review', () => {
    const component = source('Premium: $300');
    expect(component.quote).toBeNull();
    expect(component.warnings.join(' ')).toContain('total');
    const options = source('Option A\nTotal Quote Premium: $1,200');
    expect(options.quote).toBeNull();
    expect(options.warnings.join(' ')).toContain('Multiple options');
  });

  it('does not turn a declaration into a quote merely because it has a premium', () => {
    const result = makeQuoteIntakeSource('policy.txt', [{ page: 1, method: 'text', confidence: null,
      text: 'POLICY DECLARATIONS\nCarrier: Example Mutual\nLine of Business: Homeowners\nTotal Premium: $1,200' }]);
    expect(result.quote).toBeNull();
    expect(result.warnings.join(' ')).toContain('not clearly identified as a quote');
  });
});
