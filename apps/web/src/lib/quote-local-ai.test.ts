import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IntakePage } from './policy-document-intake';
import { extractQuoteFieldsLocally } from './quote-local-ai';

const pages: IntakePage[] = [
  { page: 1, method: 'text', confidence: null, text: [
    'CEDAR EXAMPLE UNDERWRITERS', 'HOMEOWNERS INSURANCE INDICATION',
    'Prepared for: Sample Household', 'Annual premium including taxes: $2,184',
  ].join('\n') },
  { page: 2, method: 'text', confidence: null, text: [
    'Coverage A - Dwelling $425,000; B Other Structures $42,500',
    'All other perils deductible $2,500.',
  ].join('\n') },
];

const fieldNames = [
  'carrier', 'line_of_business', 'full_name', 'address', 'policy_number', 'effective_date',
  'expiration_date', 'premium', 'coverage_limits', 'deductibles', 'vehicles',
  'drivers', 'properties', 'additional_details',
];

function response(fields: Record<string, unknown>): Response {
  const empty = { value: '', page: 1, evidence: '' };
  return Response.json({ message: { content: JSON.stringify({
    fields: Object.fromEntries(fieldNames.map((field) => [field, fields[field] ?? empty])),
  }) } });
}

afterEach(() => vi.unstubAllEnvs());

describe('private quote AI extraction', () => {
  it('uses only the local Ollama endpoint and keeps evidence attached to its source page', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({
      carrier: { value: 'CEDAR EXAMPLE UNDERWRITERS', page: 1, evidence: 'CEDAR EXAMPLE UNDERWRITERS' },
      line_of_business: { value: 'Homeowners Insurance Indication', page: 1, evidence: 'HOMEOWNERS INSURANCE INDICATION' },
      full_name: { value: 'Sample Household', page: 1, evidence: 'Prepared for: Sample Household' },
      premium: { value: '{"annual":2184}', page: 1, evidence: '"Annual premium including taxes: $2,184"' },
      }))
      .mockResolvedValueOnce(response({
      coverage_limits: { value: '{"A":"Dwelling","limit":425000,"B":"Other Structures","limit":42500}', page: 2,
        evidence: 'Coverage A - Dwelling $425,000; B Other Structures $42,500' },
      additional_details: { value: 'Water backup not selected', page: 2, evidence: 'Water backup not selected.' },
      properties: { value: 'Sample Household', page: 1, evidence: 'Prepared for: Sample Household' },
      }));
    const result = await extractQuoteFieldsLocally(pages, fetcher);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/chat');
    expect(result.carrier?.values[0]).toMatchObject({ value: 'CEDAR EXAMPLE UNDERWRITERS', page: 1 });
    expect(result.line_of_business?.values[0].value).toBe('Homeowners Insurance');
    expect(result.premium?.values[0].excerpt).toContain('Annual premium');
    expect(result.premium?.values[0].value).toBe('2184');
    expect(result.coverage_limits?.values[0].value).toContain('Other Structures: 42500');
    expect(result.coverage_limits?.values).toHaveLength(1);
    expect(result.properties).toBeUndefined();
    expect(result.full_name?.values).toHaveLength(1);
  });

  it('merges cross-page values and flags conflicting quote totals for review', async () => {
    const longPages = [{ ...pages[0], text: `${pages[0].text} ${'x'.repeat(13800)}` },
      { ...pages[1], text: `${pages[1].text}\nAnnual premium: $2,500` }];
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ premium: { value: '2184', page: 1, evidence: 'Annual premium including taxes: $2,184' } }))
      .mockResolvedValueOnce(response({}))
      .mockResolvedValueOnce(response({ premium: { value: '2500', page: 2, evidence: 'Annual premium: $2,500' } }))
      .mockResolvedValueOnce(response({}));
    const result = await extractQuoteFieldsLocally(longPages, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(result.premium?.state).toBe('conflict');
    expect(result.premium?.values).toHaveLength(2);
  });

  it('surfaces every amount in a quote premium excerpt instead of silently choosing one', async () => {
    const text = `${pages[0].text}\nSix-month premium total: $842.60; paid-in-full total: $824.60`;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ premium: {
        value: '842.60', page: 1, evidence: 'Six-month premium total: $842.60; paid-in-full total: $824.60',
      } }))
      .mockResolvedValueOnce(response({}));
    const result = await extractQuoteFieldsLocally([{ ...pages[0], text }], fetcher);
    expect(result.premium?.state).toBe('conflict');
    expect(result.premium?.values.map((entry) => entry.value)).toEqual(['842.60', '824.60']);
  });

  it('recovers the complete cited premium from source text and rejects truncated coverage amounts', async () => {
    const text = [
      'Annual total premium: $1,248.00',
      'Bodily Injury Liability: $100,000 per person / $300,000 per accident',
    ].join('\n');
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({
        premium: { value: '248.00', page: 1, evidence: '1,248.00' },
      }))
      .mockResolvedValueOnce(response({
        coverage_limits: { value: 'Bodily Injury Liability: 0 per person / 0 per accident', page: 1,
          evidence: '100,000 per person / $300,000' },
      }));
    const result = await extractQuoteFieldsLocally([{ ...pages[0], text }], fetcher);
    expect(result.premium?.values[0]).toMatchObject({ value: '1248.00', excerpt: 'Annual total premium: $1,248.00' });
    expect(result.coverage_limits).toBeUndefined();
  });

  it('retains only cited source text when coverage results mix real and invented amounts', async () => {
    const text = 'Each occurrence liability limit: $1,000,000\nProperty deductible: $1,000';
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({}))
      .mockResolvedValueOnce(response({
        coverage_limits: { value: 'Each occurrence: 1000000\nBuilding: 500000', page: 1, evidence: 'Each occurrence liability limit: $1,000,000' },
        deductibles: { value: 'Property: 1000\nBuilding: 500000', page: 1, evidence: 'Property deductible: $1,000' },
      }));
    const result = await extractQuoteFieldsLocally([{ ...pages[0], text }], fetcher, 'policy');
    expect(result.coverage_limits?.values[0].value).toBe('Each occurrence liability limit: $1,000,000');
    expect(result.deductibles?.values[0].value).toBe('Property deductible: $1,000');
  });

  it('rejects a non-loopback AI endpoint rather than sending account documents elsewhere', async () => {
    vi.stubEnv('CRM_QUOTE_AI_URL', 'https://example.com/api/chat');
    const fetcher = vi.fn<typeof fetch>();
    await expect(extractQuoteFieldsLocally(pages, fetcher)).rejects.toThrow('restricted to the private on-device service');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails visibly when the local model returns malformed output', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ message: { content: 'not JSON' } }));
    await expect(extractQuoteFieldsLocally(pages.slice(0, 1), fetcher)).rejects.toThrow('invalid structured data');
  });

  it('extracts an issued policy number using the same private evidence validation', async () => {
    const policyPages = [{ ...pages[0], text: 'Policy number: SYN-1234\nIssued policy declarations' }];
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ policy_number: { value: 'SYN-1234', page: 1, evidence: 'Policy number: SYN-1234' } }))
      .mockResolvedValueOnce(response({}));
    const result = await extractQuoteFieldsLocally(policyPages, fetcher, 'policy');
    expect(result.policy_number?.values[0].value).toBe('SYN-1234');
    expect(String(fetcher.mock.calls[0][1]?.body)).toContain('policy_number');
  });

  it('fails visibly before sending documents that exceed the local AI processing limit', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const longPages = Array.from({ length: 11 }, (_, index) => ({
      page: index + 1, method: 'text' as const, confidence: null, text: 'synthetic '.repeat(1400),
    }));
    await expect(extractQuoteFieldsLocally(longPages, fetcher)).rejects.toMatchObject({ code: 'too_large' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
