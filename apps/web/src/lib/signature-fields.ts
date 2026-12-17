import type { EmailDesign, EmailDocument, EmailRow, EmailTextNode } from '@crm/shared';

export const SIGNATURE_FIELD_CATALOG = [
  ['agent_name', 'Agent name'], ['agent_role', 'Agent role'], ['agent_email', 'Agent email'], ['agent_phone', 'Agent phone'],
  ['agency_name', 'Agency name'], ['agency_address', 'Agency address'], ['agency_email', 'Agency email'],
  ['agency_phone', 'Agency phone'], ['agency_alternate_phone', 'Agency alternate phone'], ['agency_website', 'Agency website'],
  ['agency_websites', 'Agency websites'], ['agency_naic', 'Agency NAIC code'], ['agency_license', 'Agency license'],
] as const;
export const SIGNATURE_FIELDS = SIGNATURE_FIELD_CATALOG.map(([key]) => key);
type SignatureField = typeof SIGNATURE_FIELD_CATALOG[number][0];
type OriginalField = 'agent_name' | 'agent_role' | 'agency_name' | 'agent_email' | 'agent_phone';
export type SignatureFields = Record<OriginalField, string> & Partial<Record<Exclude<SignatureField, OriginalField>, string>>;
const originalFields: readonly OriginalField[] = ['agent_name', 'agent_role', 'agency_name', 'agent_email', 'agent_phone'];
const pattern = new RegExp(`\\{\\{\\s*(${SIGNATURE_FIELDS.join('|')})\\s*(?:\\|\\s*([^{}\\r\\n]{0,120}?)\\s*)?\\}\\}`, 'g');

export function isSignatureFields(value: unknown): value is SignatureFields {
  if (typeof value !== 'object' || value === null) return false;
  const fields = value as Record<string, unknown>;
  return originalFields.every((key) => typeof fields[key] === 'string')
    && SIGNATURE_FIELDS.every((key) => fields[key] === undefined || typeof fields[key] === 'string');
}

export function signatureFieldsMatch(current: SignatureFields, approved: SignatureFields): boolean {
  return SIGNATURE_FIELDS.every((key) => approved[key] === undefined || current[key] === approved[key]);
}

export function validateSignatureFields(text: string): void {
  const rest = text.replace(pattern, '');
  if (/[{}]/.test(rest)) throw new Error('Use only the available signature tags, without splitting a tag across styles.');
}

export function replaceSignatureFields(text: string, fields: SignatureFields): string {
  return text.replace(pattern, (_, field: SignatureField, fallback: string | undefined) =>
    fields[field]?.trim() ? fields[field]! : fallback?.trim() || '');
}

export function signatureFieldsPresent(text: string): boolean {
  return (text.match(pattern)?.length ?? 0) > 0;
}

export function signatureDocumentFields(document: EmailDocument, fields: SignatureFields): EmailDocument {
  const map = (node: EmailTextNode): EmailTextNode | null => {
    if (node.type === 'text') {
      const text = replaceSignatureFields(node.text ?? '', fields);
      return text ? { ...node, text } : null;
    }
    return { ...node, ...(node.content ? { content: node.content.map(map).filter((child): child is EmailTextNode => child !== null) } : {}) };
  };
  return { ...map(document)!, type: 'doc' };
}

export function signatureRowsFields(rows: EmailRow[], fields: SignatureFields): EmailRow[] {
  return rows.map((row) => ({ ...row, columns: row.columns.map((column) => column.map((block) =>
    block.document ? { ...block, document: signatureDocumentFields(block.document, fields) } : block)) }));
}

export function signatureDesignFields(design: EmailDesign | undefined, fields: SignatureFields): EmailDesign | undefined {
  if (!design?.rows) return design;
  return { ...design, rows: design.rows.map((row) => row.signature ? signatureRowsFields([row], fields)[0]! : row) };
}

export function signatureDesignHasFields(design: EmailDesign | undefined): boolean {
  return Boolean(design?.rows?.some((row) => row.signature && signatureFieldsPresent(JSON.stringify(row))));
}

export function validateSignatureDocumentFields(document: EmailDocument): void {
  const visit = (node: EmailTextNode): void => {
    if (node.type === 'text') validateSignatureFields(node.text ?? '');
    node.content?.forEach(visit);
  };
  visit(document);
}
