import { extractQuoteFields, type QuoteExtraction } from './quote-document-intake';
import { quoteFields, type QuoteFields } from './quote-options';
import { INTAKE_DETAIL_FIELDS, type IntakeField, type IntakePage } from './policy-document-intake';

export interface QuoteIntakeSource {
  source_name: string;
  pages: IntakePage[];
  fields: QuoteExtraction;
  warnings: string[];
  quote_id: string | null;
  quote: QuoteFields | null;
  extraction_method?: 'local_ai' | 'rules_fallback';
}

const extractionWarnings = [
  'This document was not clearly identified as a quote.',
  'Multiple options may be present; review the source before saving.',
  'Some extracted values conflict.',
  'Carrier, line of business, or total premium could not be identified unambiguously.',
  'Confirm whether the premium is the total for this quote.',
  'The extracted quote details need review before a quote can be saved.',
];
const quoteNoteFields = ['address', 'vehicles', 'drivers', 'properties', 'additional_details'] as const satisfies readonly IntakeField[];
const quoteNoteLabels = {
  address: 'Mailing address',
  vehicles: 'Vehicles',
  drivers: 'Drivers',
  properties: 'Properties / locations',
  additional_details: 'Additional quote details',
} as const satisfies Record<typeof quoteNoteFields[number], string>;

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
  purpose?: 'quote' | 'policy';
  reviewed_sources?: number[];
}

export function makeQuoteIntakeSource(sourceName: string, pages: IntakePage[], warnings: string[] = []): QuoteIntakeSource {
  const fields = extractQuoteFields(pages);
  const source: QuoteIntakeSource = { source_name: sourceName,
    pages: pages.map(({ page, text, method, confidence }) => ({ page, text, method, confidence })),
    fields, warnings: [...warnings], quote_id: null, quote: null, extraction_method: 'rules_fallback' };
  buildQuoteIntakeDraft(source);
  return source;
}

export function quoteIntakeNotes(fields: QuoteExtraction): string {
  return quoteNoteFields.flatMap((field) => {
    const values = [...new Set(fields[field]?.values.map((entry) => entry.value.trim()).filter(Boolean) ?? [])];
    return values.length ? [`${quoteNoteLabels[field]}:\n${values.join('\n')}`] : [];
  }).join('\n\n');
}

export function mergeLocalInsuranceFields(existing: QuoteExtraction, ai: QuoteExtraction): QuoteExtraction {
  const merged: QuoteExtraction = { ...existing, ...ai };
  for (const field of INTAKE_DETAIL_FIELDS) {
    if (field === 'additional_details' || !existing[field] || !ai[field]) continue;
    const values = [...existing[field].values];
    for (const candidate of ai[field].values) {
      const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();
      if (!values.some((entry) => entry.page === candidate.page
        && (normalize(entry.excerpt) === normalize(candidate.excerpt) || normalize(entry.value) === normalize(candidate.value)))) {
        values.push(candidate);
      }
    }
    merged[field] = { state: 'found', values };
  }
  return merged;
}

export function applyLocalQuoteExtraction(source: QuoteIntakeSource, fields: QuoteExtraction): void {
  source.fields = mergeLocalInsuranceFields(source.fields, fields);
  source.extraction_method = 'local_ai';
  source.warnings = source.warnings.filter((warning) => !extractionWarnings.includes(warning));
  source.quote_id = null;
  source.quote = null;
  buildQuoteIntakeDraft(source);
}

function buildQuoteIntakeDraft(source: QuoteIntakeSource): void {
  const { fields } = source;
  const single = (field: IntakeField): string => {
    const candidate = fields[field];
    return candidate?.state === 'found' ? candidate.values[0]?.value ?? '' : '';
  };
  const text = source.pages.map((page) => page.text).join('\n');
  if (!/\b(?:quote|quotation|proposal|indication)\b/i.test(text)) source.warnings.push('This document was not clearly identified as a quote.');
  if (/\b(?:option|plan|alternative)\s*(?:[a-z]|\d+)\b/i.test(text)) source.warnings.push('Multiple options may be present; review the source before saving.');
  if (Object.values(fields).some((field) => field?.state === 'conflict')) source.warnings.push('Some extracted values conflict.');
  if (!single('carrier') || !single('line_of_business') || !single('premium')) {
    source.warnings.push('Carrier, line of business, or total premium could not be identified unambiguously.');
  } else if (!fields.premium?.values.every((entry) => /\b(?:(?:total|quoted|quote|full\s+term|annual|six[- ]month)\b[\s\S]*\bpremium\b|\bpremium\b[\s\S]*\b(?:total|annual|six[- ]month|full\s+term)\b)/i.test(entry.excerpt))) {
    source.warnings.push('Confirm whether the premium is the total for this quote.');
  }
  if (source.warnings.length) return;
  const details = (field: IntakeField): string => [...new Set(fields[field]?.values.map((entry) => entry.value) ?? [])].join('\n');
  try {
    source.quote = quoteFields({
      carrier: single('carrier'), line_of_business: single('line_of_business'), premium: single('premium'),
      effective_date: single('effective_date'), expiration_date: single('expiration_date'),
      limits: details('coverage_limits'), deductibles: details('deductibles'),
      notes: quoteIntakeNotes(fields), status: 'draft',
    });
    source.quote_id = globalThis.crypto.randomUUID();
  } catch {
    source.warnings.push('The extracted quote details need review before a quote can be saved.');
  }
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
