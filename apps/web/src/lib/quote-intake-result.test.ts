import { describe, expect, it } from 'vitest';
import { applyLocalQuoteExtraction, makeQuoteIntakeSource, reconcileQuoteAccount } from './quote-intake-result';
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

  it('accepts a homeowners indication as a quote when the AI supplies a verified insured and annual premium', async () => {
    const result = makeQuoteIntakeSource('synthetic-home.txt', [{
      page: 1, method: 'text', confidence: null, text: [
        'CEDAR EXAMPLE UNDERWRITERS', 'HOMEOWNERS INSURANCE INDICATION',
        'Prepared for: Sample Household', 'Annual premium including taxes: $2,184',
      ].join('\n'),
    }]);
    applyLocalQuoteExtraction(result, {
      carrier: { state: 'found', values: [{ value: 'Cedar Example Underwriters', page: 1, excerpt: 'CEDAR EXAMPLE UNDERWRITERS' }] },
      line_of_business: { state: 'found', values: [{ value: 'Homeowners Insurance', page: 1, excerpt: 'HOMEOWNERS INSURANCE INDICATION' }] },
      full_name: { state: 'found', values: [{ value: 'Sample Household', page: 1, excerpt: 'Prepared for: Sample Household' }] },
      premium: { state: 'found', values: [{ value: '2184', page: 1, excerpt: 'Annual premium including taxes: $2,184' }] },
    });
    reconcileQuoteAccount(result, 'Sample Household');
    expect(result.quote).toMatchObject({ carrier: 'Cedar Example Underwriters', line_of_business: 'Homeowners Insurance', premium: 2184 });
    expect(result.extraction_method).toBe('local_ai');
  });

  it('carries extracted addresses, vehicles and quote conditions into draft notes', () => {
    const result = source('Total Quote Premium: $1,200');
    applyLocalQuoteExtraction(result, {
      address: { state: 'found', values: [{ value: '100 Synthetic Street', page: 1, excerpt: '100 Synthetic Street' }] },
      vehicles: { state: 'found', values: [{ value: '2022 Example Sedan', page: 1, excerpt: '2022 Example Sedan' }] },
      additional_details: { state: 'found', values: [{ value: 'Roadside coverage declined', page: 1, excerpt: 'Roadside coverage declined' }] },
    });
    reconcileQuoteAccount(result, 'Synthetic LLC');
    expect(result.quote?.notes).toContain('Mailing address:\n100 Synthetic Street');
    expect(result.quote?.notes).toContain('Vehicles:\n2022 Example Sedan');
    expect(result.quote?.notes).toContain('Additional quote details:\nRoadside coverage declined');
  });

  it('retains independently sourced coverage rows when the AI only cites one', () => {
    const result = source('Total Quote Premium: $1,200\nEach occurrence: $1,000,000\nGeneral aggregate: $2,000,000');
    applyLocalQuoteExtraction(result, { coverage_limits: { state: 'found', values: [{
      value: 'Each occurrence: $1,000,000', page: 1, excerpt: 'Each occurrence: $1,000,000',
    }] } });
    expect(result.fields.coverage_limits?.values.map((entry) => entry.value)).toEqual([
      'Each occurrence: $1,000,000', 'General aggregate: $2,000,000',
    ]);
  });
});
