import { randomUUID } from 'node:crypto';
import { extractQuoteFields, type QuoteExtraction } from './quote-document-intake';
import { quoteFields, type QuoteFields } from './quote-options';
import type { IntakeField, IntakePage } from './policy-document-intake';

export interface QuoteIntakeSource {
  source_name: string;
  pages: IntakePage[];
  fields: QuoteExtraction;
  warnings: string[];
  quote_id: string | null;
  quote: QuoteFields | null;
}

export interface QuoteIntakeJob {
  id: string;
  client_id: string;
  lead_id: string | null;
  file_id: string;
  state: 'queued' | 'processing' | 'completed' | 'failed';
  attempts: number;
  result: QuoteIntakeSource[] | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
  file: { file_name: string } | null;
}

export function makeQuoteIntakeSource(sourceName: string, pages: IntakePage[], warnings: string[] = []): QuoteIntakeSource {
  const fields = extractQuoteFields(pages);
  const source: QuoteIntakeSource = { source_name: sourceName,
    pages: pages.map(({ page, text, method, confidence }) => ({ page, text, method, confidence })),
    fields, warnings: [...warnings], quote_id: null, quote: null };
  const single = (field: IntakeField): string => {
    const candidate = fields[field];
    return candidate?.state === 'found' ? candidate.values[0]?.value ?? '' : '';
  };
  const text = pages.map((page) => page.text).join('\n');
  if (!/\b(?:quote|quotation|proposal)\b/i.test(text)) source.warnings.push('This document was not clearly identified as a quote.');
  if (/\b(?:option|plan|alternative)\s*(?:[a-z]|\d+)\b/i.test(text)) source.warnings.push('Multiple options may be present; review the source before saving.');
  if (Object.values(fields).some((field) => field?.state === 'conflict')) source.warnings.push('Some extracted values conflict.');
  if (!single('carrier') || !single('line_of_business') || !single('premium')) {
    source.warnings.push('Carrier, line of business, or total premium could not be identified unambiguously.');
  } else if (!fields.premium?.values.every((entry) => /\b(?:total|full\s+term|quoted|quote)\b[\s\S]*\bpremium\b/i.test(entry.excerpt))) {
    source.warnings.push('Confirm whether the premium is the total for this quote.');
  }
  if (source.warnings.length) return source;
  const details = (field: IntakeField): string => [...new Set(fields[field]?.values.map((entry) => entry.value) ?? [])].join('\n');
  try {
    source.quote = quoteFields({
      carrier: single('carrier'), line_of_business: single('line_of_business'), premium: single('premium'),
      effective_date: single('effective_date'), expiration_date: single('expiration_date'),
      limits: details('coverage_limits'), deductibles: details('deductibles'), notes: '', status: 'draft',
    });
    source.quote_id = randomUUID();
  } catch {
    source.warnings.push('The extracted quote details need review before a quote can be saved.');
  }
  return source;
}

export function reconcileQuoteAccount(source: QuoteIntakeSource, accountName: string): void {
  const normalize = (value: string): string => value.toLocaleLowerCase('en-US').replace(/[^a-z0-9]/g, '');
  const insured = source.fields.full_name;
  if (!insured || insured.state !== 'found' || !normalize(accountName)
    || !insured.values.every((entry) => normalize(entry.value) === normalize(accountName))) {
    source.warnings.push('Confirm that the named insured matches this account.');
    source.quote = null;
    source.quote_id = null;
  }
}
