import { describe, expect, it } from 'vitest';
import { documentFromText, emailDocumentHtml, parseEmailRows, type EmailRow } from '@crm/shared';
import { editableSignatureRows } from './signature-editor-rows';

describe('editableSignatureRows', () => {
  it('converts an existing signature body into an editable text block without changing other blocks', () => {
    const body = { id: 'body', type: 'body', color: '#000000', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' } as const;
    const rows: EmailRow[] = [{ id: 'row', background: '#ffffff', columns: [[body]] }];
    const editable = editableSignatureRows(rows, '{{agent_name}}');
    expect(rows[0]?.columns[0]?.[0]).toEqual(body);
    expect(editable[0]?.columns[0]?.[0]).toMatchObject({ type: 'text', document: documentFromText('{{agent_name}}') });
    expect(parseEmailRows(editable, { allowMissingBody: true })).toBeDefined();
  });

  it('keeps an existing formatted signature when converting its body', () => {
    const rows: EmailRow[] = [{ id: 'row', background: '#ffffff', columns: [[{
      id: 'body', type: 'body', color: '#000000', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left',
    }]] }];
    const document = { type: 'doc' as const, content: [{ type: 'paragraph', content: [{
      type: 'text', text: 'Name', marks: [{ type: 'textStyle', attrs: { fontFamily: 'Georgia' } }],
    }] }] };
    const editable = editableSignatureRows(rows, 'Name', document);
    expect(emailDocumentHtml(editable[0]!.columns[0]![0]!.document!)).toContain('font-family:Georgia');
  });
});
