import {
  INTAKE_DETAIL_FIELDS,
  INTAKE_FIELDS,
  suggestPolicyFields,
  type IntakeField,
  type IntakePage,
} from './policy-document-intake';

export interface QuoteFieldEvidence {
  value: string;
  page: number;
  excerpt: string;
}

export interface QuoteExtractedField {
  state: 'found' | 'conflict';
  values: QuoteFieldEvidence[];
}

export type QuoteExtraction = Partial<Record<IntakeField, QuoteExtractedField>>;

/**
 * Extract candidates rather than treating a quote as a policy or guessing
 * which of several carrier options a conflicting value belongs to.
 */
export function extractQuoteFields(pages: IntakePage[]): QuoteExtraction {
  const suggestions = pages.flatMap((page) => suggestPolicyFields([page]).suggestions);
  const output: QuoteExtraction = {};
  for (const field of Object.keys(INTAKE_FIELDS) as IntakeField[]) {
    const candidates = suggestions.filter((item) => item.field === field);
    if (!candidates.length) continue;

    const detail = INTAKE_DETAIL_FIELDS.some((item) => item === field);
    const values = candidates.map(({ value, page, excerpt }) => ({ value, page, excerpt }));
    const distinct = new Set(values.map((item) => item.value));
    output[field] = { state: !detail && distinct.size > 1 ? 'conflict' : 'found', values };
  }
  return output;
}
