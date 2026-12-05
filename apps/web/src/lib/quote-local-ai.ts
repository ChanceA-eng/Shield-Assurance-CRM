import type { QuoteExtraction } from './quote-document-intake';
import type { IntakeField, IntakePage } from './policy-document-intake';

const MODEL = 'qwen3.5:4b';
const MAX_CHUNKS = 10;
const MAX_CHUNK_CHARS = 14000;
const DEFAULT_ENDPOINT = 'http://127.0.0.1:11434/api/chat';
const quoteFields = [
  'carrier', 'line_of_business', 'full_name', 'address', 'policy_number', 'effective_date',
  'expiration_date', 'premium', 'coverage_limits', 'deductibles', 'vehicles',
  'drivers', 'properties', 'additional_details',
] as const satisfies readonly IntakeField[];
type QuoteField = typeof quoteFields[number];
const extractionPasses: Array<{ fields: readonly QuoteField[]; prompt: string; maxTokens: number }> = [
  {
    fields: ['carrier', 'line_of_business', 'full_name', 'address', 'effective_date', 'expiration_date', 'premium'],
    maxTokens: 700,
    prompt: 'Read the quote page below and fill all required fields. Do not leave a field blank when its value is written on the page. carrier: the insurance company underwriting the quote, not agency/broker. line_of_business: product title. full_name: explicitly Named insured/Insured/Prepared for. address: named insured mailing address. effective_date and expiration_date: policy term dates in ISO format. premium: the full-term or annual TOTAL only; value is numeric amount or JSON object with labeled totals if several alternatives are shown. Each candidate must cite an exact substring from the page and its actual page number. Only return blank where absent. Evidence must be copied exactly. Do not infer.',
  },
  {
    fields: ['coverage_limits', 'deductibles', 'vehicles', 'drivers', 'properties', 'additional_details'],
    maxTokens: 900,
    prompt: 'Extract the complete coverage and risk details from this insurance quote. Check every coverage row and amount; do not omit a coverage because another section is more prominent. Commercial property: include building, business personal property/contents, business income, valuation and property deductibles. Commercial liability: include each occurrence, general aggregate, products/completed operations, rented premises, medical and other stated limits. Auto: include bodily injury/property damage, PIP/medical, UM/UIM, vehicle coverages, deductibles and listed vehicles. Home: include Coverage A-F, sublimits, named perils and separate wind/hail/water deductibles. Put every distinct limit in coverage_limits as concise newline-separated coverage-name and amount lines; do not mix premiums or deductibles into limits. Put every deductible in deductibles. Put vehicles, drivers and insured locations in their respective fields. Include excluded, declined, not-selected coverages and quote conditions in additional_details. Fill every fixed field; absent fields use empty value/evidence and page 1. Evidence is an exact short excerpt from the supplied page. Do not infer.',
  },
];

function fieldSchema(fields: readonly QuoteField[]): Record<string, unknown> {
  const quoteFieldSet = {
    type: 'object',
    properties: {
      value: { type: 'string' },
      page: { type: 'integer' },
      evidence: { type: 'string' },
    },
    required: ['value', 'page', 'evidence'],
    additionalProperties: false,
  };
  return {
    type: 'object',
    properties: {
      fields: {
        type: 'object',
        properties: Object.fromEntries(fields.map((field) => [field, quoteFieldSet])),
        required: fields,
        additionalProperties: false,
      },
    },
    required: ['fields'],
    additionalProperties: false,
  };
}

interface Candidate { field: QuoteField; value: string; page: number; evidence: string }

function numericTokens(value: string): string[] {
  return [...value.matchAll(/(?<![\d,])\d[\d,]*(?:\.\d{1,2})?(?![\d,])/g)]
    .map((match) => match[0].replace(/,/g, ''));
}

export class QuoteLocalAiError extends Error {
  constructor(public readonly code: 'too_large' | 'processing_failed', message: string) {
    super(message);
  }
}

function pageChunks(pages: IntakePage[]): string[] {
  const chunks: string[] = [];
  let chunk = '';
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/);
    let segment = '';
    const flushSegment = (): void => {
      if (!segment.trim()) return;
      const framed = `Page ${page.page}:\n${segment}`;
      if (chunk && chunk.length + framed.length > MAX_CHUNK_CHARS) {
        chunks.push(chunk);
        chunk = '';
      }
      if (framed.length <= MAX_CHUNK_CHARS) chunk += `${chunk ? '\n\n' : ''}${framed}`;
      else {
        for (let offset = 0; offset < segment.length; offset += MAX_CHUNK_CHARS - 64) {
          const part = `Page ${page.page}:\n${segment.slice(offset, offset + MAX_CHUNK_CHARS - 64)}`;
          if (chunk) { chunks.push(chunk); chunk = ''; }
          chunks.push(part);
        }
      }
      segment = '';
    };
    for (const line of lines) {
      if (segment && segment.length + line.length + 1 > MAX_CHUNK_CHARS - 64) flushSegment();
      segment += `${segment ? '\n' : ''}${line}`;
    }
    flushSegment();
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function parseCandidates(content: string, pages: IntakePage[], allowedFields: readonly QuoteField[]): Candidate[] {
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { throw new Error('Local quote AI returned invalid structured data.'); }
  if (!parsed || typeof parsed !== 'object' || !('fields' in parsed) || !parsed.fields
    || typeof parsed.fields !== 'object' || Array.isArray(parsed.fields)) {
    throw new Error('Local quote AI returned an invalid result.');
  }
  const candidates: Candidate[] = [];
  for (const [key, item] of Object.entries(parsed.fields)) {
    const field = allowedFields.find((candidate) => candidate === key);
    if (!field || !item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const value = typeof row.value === 'string' ? row.value : '';
    const evidence = typeof row.evidence === 'string'
      ? row.evidence.trim().replace(/^(?:["'`“‘]+)|(?:["'`”’]+)$/g, '').trim()
      : '';
    const pageNumber = typeof row.page === 'number' ? row.page : NaN;
    if (!value.trim() || value.length > 12000 || !evidence.trim() || evidence.length > 1600
      || !Number.isSafeInteger(pageNumber)) continue;
    const page = pages.find((candidate) => candidate.page === pageNumber);
    if (!page) continue;
    const exact = page.text.includes(evidence);
    const normalized = (value: string): string => value.replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US');
    let excerpt = exact ? evidence : page.text.split(/\r?\n/).find((line) => normalized(line).includes(normalized(evidence)));
    if (!excerpt && normalized(page.text).includes(normalized(evidence))) excerpt = evidence;
    if (!excerpt) {
      const sourceLines = page.text.split(/\r?\n/);
      const fragments = evidence.split(/(?:\.{3}|…|\r?\n)/).map((part) => part.trim()).filter(Boolean);
      const matched = fragments.map((part) => sourceLines.find((line) => normalized(line).includes(normalized(part))));
      if (matched.length && matched.every((line): line is string => Boolean(line)) && fragments.every((part) => part.length >= 8)) {
        excerpt = [...new Set(matched)].join('\n');
      }
    }
    if (!excerpt) continue;
    const sourceLines = page.text.split(/\r?\n/);
    const evidenceLines = sourceLines.filter((line) => {
      const source = normalized(line);
      const citation = normalized(excerpt);
      return source.includes(citation) || citation.includes(source);
    });
    const sourceEvidence = evidenceLines.length ? [...new Set(evidenceLines)].join('\n') : excerpt;
    const sourceNumbers = new Set(numericTokens(sourceEvidence));
    const candidateNumbers = numericTokens(value);
    const hasSourcePremium = /\$\s*\d[\d,]*(?:\.\d{1,2})?/.test(sourceEvidence);
    let groundedValue = value.trim();
    if (field !== 'premium' && candidateNumbers.some((number) => !sourceNumbers.has(number))) {
      if (!['coverage_limits', 'deductibles'].includes(field) || !candidateNumbers.some((number) => sourceNumbers.has(number))) continue;
      groundedValue = sourceEvidence;
    }
    if (field === 'premium' && !hasSourcePremium && candidateNumbers.some((number) => !sourceNumbers.has(number))) continue;
    const candidatesForValue = normalizeCandidateValues(
      field,
      field === 'additional_details' ? sourceEvidence : groundedValue,
      page.page,
      sourceEvidence,
    );
    candidates.push(...candidatesForValue);
  }
  return candidates;
}

function normalizeCandidateValues(field: QuoteField, value: string, page: number, evidence: string): Candidate[] {
  if (field === 'line_of_business') {
    value = value.replace(/\b(?:quote|quotation|proposal|indication)\b[\s\S]*$/i, '').replace(/[-: ]+$/, '').trim();
  }
  if (field === 'properties' && /\b(?:prepared for|named insured|insured name|applicant)\b/i.test(evidence)) {
    field = 'full_name';
  }
  if (field === 'premium') {
    const amounts = [...evidence.matchAll(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/g)].map((match) => match[1].replace(/,/g, ''));
    const citedNumbers = new Set(numericTokens(evidence));
    try {
      amounts.push(...Object.values(JSON.parse(value) as Record<string, unknown>)
        .filter((entry): entry is number | string => typeof entry === 'number' || typeof entry === 'string')
        .map(String)
        .filter((entry) => /^(?:[$]?\s*)?\d[\d,]*(?:\.\d{1,2})?$/.test(entry.trim()))
        .map((entry) => entry.replace(/[$,\s]/g, ''))
        .filter((amount) => citedNumbers.has(amount)));
    } catch { /* Treat non-JSON model output as a review candidate. */ }
    if (/^(?:[$]?\s*)?\d[\d,]*(?:\.\d{1,2})?$/.test(value)) {
      const amount = value.replace(/[$,\s]/g, '');
      if (citedNumbers.has(amount)) amounts.push(amount);
    }
    const unique = [...new Set(amounts)];
    if (unique.length) return unique.map((amount) => ({ field, value: amount, page, evidence }));
  }
  if (['coverage_limits', 'deductibles', 'vehicles', 'drivers', 'properties', 'additional_details'].includes(field)) {
    if (field === 'coverage_limits') {
      const pairs = [...value.matchAll(/"([^"]+)"\s*:\s*("(?:\\.|[^"])*"|-?\d+(?:\.\d+)?)/g)];
      if (pairs.length) {
        const lines: string[] = [];
        for (const pair of pairs) {
          const label = pair[1].replace(/_/g, ' ');
          const entry = pair[2].startsWith('"') ? JSON.parse(pair[2]) as string : pair[2];
          if (label === 'limit' && lines.length) lines[lines.length - 1] += `: ${entry}`;
          else lines.push(`${label}: ${entry}`);
        }
        value = lines.join('\n');
      }
    }
    try {
      const details: unknown = JSON.parse(value);
      if (details && typeof details === 'object' && !Array.isArray(details)) {
        const lines = Object.entries(details).flatMap(([name, entry]) => {
          if (entry === null || typeof entry === 'object') return [];
          const label = name.replace(/_/g, ' ');
          return [`${label}: ${String(entry)}`];
        });
        if (lines.length) value = lines.join('\n');
      }
    } catch { /* Keep source-grounded plain-text values unchanged. */ }
  }
  if (/^(?:included|declined|excluded|not selected|not included|not covered)\b/i.test(evidence)
    || /\b(?:declined|excluded|not selected|not included|not covered)\b/i.test(evidence)) field = 'additional_details';
  return [{ field, value, page, evidence }];
}

function localEndpoint(): string {
  const value = process.env.CRM_QUOTE_AI_URL ?? DEFAULT_ENDPOINT;
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('The local quote AI endpoint is invalid.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/api/chat' || url.search || url.hash) {
    throw new Error('Quote AI is restricted to the private on-device service.');
  }
  return url.href;
}

export async function extractQuoteFieldsLocally(
  pages: IntakePage[],
  fetcher: typeof fetch = fetch,
  purpose: 'quote' | 'policy' = 'quote',
): Promise<QuoteExtraction> {
  const chunks = pageChunks(pages.filter((page) => page.text.trim()));
  if (!chunks.length) throw new QuoteLocalAiError('processing_failed', 'There is no readable quote text for the local AI.');
  if (chunks.length > MAX_CHUNKS) {
    throw new QuoteLocalAiError('too_large', 'This document exceeds the private AI processing limit; review the original document.');
  }

  const output: QuoteExtraction = {};
  const endpoint = localEndpoint();
  for (const chunk of chunks) {
    const passes = purpose === 'policy' ? [
      { ...extractionPasses[0], fields: [...extractionPasses[0].fields, 'policy_number' as const],
        prompt: `${extractionPasses[0].prompt.replaceAll('quote', 'policy')} policy_number: the issued policy number exactly as shown, not a quote or application number.` },
      { ...extractionPasses[1], prompt: extractionPasses[1].prompt.replaceAll('quote', 'policy') },
    ] : extractionPasses;
    for (const pass of passes) {
      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(240000),
        body: JSON.stringify({
          model: MODEL,
          stream: false,
          keep_alive: '5m',
          think: false,
          format: fieldSchema(pass.fields),
          options: { temperature: 0, top_k: 1, num_ctx: 8192, num_predict: pass.maxTokens },
          messages: [
            { role: 'system', content: `${pass.prompt} Never return Social Security numbers, dates of birth, driver's license numbers, tax IDs, bank details, or payment card numbers. Any additional_details value must be an exact source excerpt; do not combine unrelated lines.` },
            { role: 'user', content: chunk },
          ],
        }),
      });
      if (!response.ok) throw new Error('The on-device quote AI is unavailable.');
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('message' in body) || !body.message
        || typeof body.message !== 'object' || !('content' in body.message) || typeof body.message.content !== 'string') {
        throw new Error('The on-device quote AI returned no result.');
      }
      const candidates = parseCandidates(body.message.content, pages, pass.fields);
      for (const candidate of candidates) {
        const field = output[candidate.field];
        const values = field?.values ?? [];
        if (!values.some((entry) => entry.value === candidate.value && entry.page === candidate.page)) {
          values.push({ value: candidate.value, page: candidate.page, excerpt: candidate.evidence });
        }
        const distinct = new Set(values.map((entry) => entry.value));
        output[candidate.field] = {
          state: !['coverage_limits', 'deductibles', 'vehicles', 'drivers', 'properties', 'additional_details'].includes(candidate.field)
            && distinct.size > 1 ? 'conflict' : 'found',
          values,
        };
      }
    }
  }
  return output;
}
