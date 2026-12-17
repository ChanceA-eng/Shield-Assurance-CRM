import { documentFromText, type EmailDocument, type EmailRow } from '@crm/shared';

export function editableSignatureRows(rows: EmailRow[], text: string, document?: EmailDocument): EmailRow[] {
  return rows.map((row) => ({ ...row, columns: row.columns.map((column) => column.map((block) =>
    block.type === 'body' ? { ...block, type: 'text' as const, document: document ?? documentFromText(text) } : block)) }));
}
