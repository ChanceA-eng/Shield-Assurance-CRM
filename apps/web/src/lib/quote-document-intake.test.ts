import { describe, expect, it } from 'vitest';
import { extractQuoteFields } from './quote-document-intake';
import type { IntakePage } from './policy-document-intake';

const page = (number: number, text: string): IntakePage => ({
  page: number, text, method: 'text', confidence: null,
});

describe('quote extraction candidates', () => {
  it('retains the page and source for each extracted quote value', () => {
    const result = extractQuoteFields([page(1, [
      'Carrier: Example Mutual',
      'Quote Type: Commercial property',
      'Total Quote Premium: $2,450.00',
      'Coverage Limits',
      'Building: $500,000',
    ].join('\n'))]);
    expect(result.carrier).toEqual({ state: 'found', values: [
      { value: 'Example Mutual', page: 1, excerpt: 'Carrier: Example Mutual' },
    ] });
    expect(result.line_of_business?.values[0].value).toBe('Commercial property');
    expect(result.premium?.values[0]).toEqual({
      value: '2450.00', page: 1, excerpt: 'Total Quote Premium: $2,450.00',
    });
    expect(result.coverage_limits?.values[0].value).toContain('Building');
  });

  it('keeps competing values unresolved and does not discard schedules', () => {
    const result = extractQuoteFields([
      page(1, 'Carrier: Example Mutual\nTotal Premium: $1,200\nVehicle Schedule\n2023 Ford Transit'),
      page(2, 'Carrier: Other Mutual\nTotal Premium: $1,800\nVehicle Schedule\n2022 Toyota Camry'),
    ]);
    expect(result.carrier?.state).toBe('conflict');
    expect(result.premium?.state).toBe('conflict');
    expect(result.premium?.values.map((entry) => entry.page)).toEqual([1, 2]);
    expect(result.vehicles?.state).toBe('found');
    expect(result.vehicles?.values).toHaveLength(2);
  });

  it('retains component premiums and treats different premiums as ambiguous', () => {
    const result = extractQuoteFields([page(1, 'Premium: $300\nTotal Quote Premium: $1,200')]);
    expect(result.premium?.state).toBe('conflict');
    expect(result.premium?.values.map((entry) => entry.value)).toEqual(['300', '1200']);
  });

  it('retains evidence for repeated values on different pages', () => {
    const result = extractQuoteFields([page(1, 'Carrier: Example Mutual'), page(2, 'Carrier: Example Mutual')]);
    expect(result.carrier?.state).toBe('found');
    expect(result.carrier?.values.map((entry) => entry.page)).toEqual([1, 2]);
  });

  it('retains a coverage that was explicitly declined', () => {
    const result = extractQuoteFields([page(1, 'Flood Insurance Quote\nCoverages\nContents: Declined\nBuilding: $250,000')]);
    expect(result.line_of_business?.values[0].value).toBe('Flood');
    expect(result.coverage_limits?.values.map((entry) => entry.value)).toContain('Contents: Declined');
  });
});
