import type { EmailDesign, EmailDocument, EmailRow, EmailTextNode } from '@crm/shared';

export const SIGNATURE_FIELDS = ['agent_name', 'agent_role', 'agency_name', 'agent_email', 'agent_phone'] as const;
export type SignatureFields = Record<typeof SIGNATURE_FIELDS[number], string>;
const pattern = /\{\{\s*(agent_name|agent_role|agency_name|agent_email|agent_phone)\s*\}\}/g;

export function isSignatureFields(value: unknown): value is SignatureFields {
  return typeof value === 'object' && value !== null && SIGNATURE_FIELDS.every((key) =>
    typeof (value as Record<string, unknown>)[key] === 'string');
}

export function validateSignatureFields(text: string): void {
  const rest = text.replace(pattern, '');
  if (/[{}]/.test(rest)) throw new Error('Use only the available signature tags, without splitting a tag across styles.');
}

export function replaceSignatureFields(text: string, fields: SignatureFields): string {
  return text.replace(pattern, (_, field: keyof SignatureFields) => fields[field]);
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
  return Boolean(design?.rows?.some((row) => row.signature && /\{\{\s*(agent_name|agent_role|agency_name|agent_email|agent_phone)\s*\}\}/.test(JSON.stringify(row))));
}

export function validateSignatureDocumentFields(document: EmailDocument): void {
  const visit = (node: EmailTextNode): void => {
    if (node.type === 'text') validateSignatureFields(node.text ?? '');
    node.content?.forEach(visit);
  };
  visit(document);
}
