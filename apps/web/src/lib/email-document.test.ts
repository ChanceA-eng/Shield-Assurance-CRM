import { describe, expect, it } from 'vitest';
import { DEFAULT_EMAIL_DESIGN, documentFromText, emailDocumentHtml, emailDocumentText, emailRowsHtml, hasSignatureRow,
  emailDesignText, emailPlainText, parseEmailDocument, parseEmailRows, renderEmailHtml, type EmailBlock, type EmailDocument, type EmailRow } from '@crm/shared';
import { messageDocument } from './email-formatting';

const signature: EmailDocument = { type: 'doc', content: [{ type: 'paragraph', content: [
  { type: 'text', text: 'Jane', marks: [{ type: 'bold' }] },
] }] };
const block = (id: string, type: EmailBlock['type']): EmailBlock => ({
  id, type, color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 4, align: 'left',
});
const rows = (): EmailRow[] => [{ id: 'row', background: '#ffffff', columns: [
  [block('body', 'body')], [{ ...block('cta', 'button'), text: 'Get a quote', href: 'https://example.test/quote' }],
] }];

describe('email-safe rich documents and layouts', () => {
  it('renders only supported formatting, escapes text, and keeps plaintext links', () => {
    const doc: EmailDocument = { type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: 'center' }, content: [
      { type: 'text', text: '<Quote>', marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.test' } }] },
    ] }] };
    expect(emailDocumentHtml(doc)).toContain('<strong>&lt;Quote&gt;</strong>');
    expect(emailDocumentText(doc)).toBe('<Quote> (https://example.test)');
    expect(emailDocumentHtml(doc)).toContain('text-align:center');
  });
  it.each([
    { type: 'doc', content: [{ type: 'script', text: 'alert(1)' }] },
    { type: 'doc', content: [{ type: 'text', text: 'go', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] },
    { type: 'doc', content: [{ type: 'text', text: 'go', marks: [{ type: 'textStyle', attrs: { color: 'red;background:url(https://bad.test)' } }] }] },
    { type: 'doc', content: [{ type: 'doc', content: [] }] },
    { type: 'doc', content: [{ type: 'text', text: 42 }] },
  ])('rejects unsafe or malformed document %#', (input) => {
    expect(() => parseEmailDocument(input)).toThrow();
  });
  it('retains rich signatures in plain, fixed and custom-layout emails, plus appended links', () => {
    for (const design of [undefined, DEFAULT_EMAIL_DESIGN, { ...DEFAULT_EMAIL_DESIGN, rows: rows() }]) {
      const html = renderEmailHtml('Hello\n\n-- \nJane\n\nhttps://example.test/file', design, {
        bodyDocument: documentFromText('Hello'), signatureDocument: signature,
      });
      expect(html).toContain('<strong>Jane</strong>');
      expect(html).toContain('href="https://example.test/file"');
    }
  });
  it('does not silently send formatting for different message text', () => {
    expect(() => messageDocument(signature, 'Different')).toThrow('no longer matches');
    expect(() => renderEmailHtml('Different', undefined, { bodyDocument: signature })).toThrow();
    expect(messageDocument(signature, 'Jane')).toEqual(signature);
  });
  it('renders an escaped hidden preheader without changing the email body', () => {
    const html = renderEmailHtml('Visible message', undefined, { preheader: 'Review <today>' });
    expect(html).toContain('display:none;max-height:0');
    expect(html).toContain('Review &lt;today&gt;');
    expect(html).toContain('Visible message');
  });
  it('keeps inserted signature rows and allows images without a description', () => {
    const inserted = parseEmailRows([...rows(), { id: 'sig', background: '#ffffff', signature: true, columns: [[
      { ...block('sig-text', 'text'), document: signature }, { ...block('logo', 'image'), url: 'https://example.test/logo.png' },
    ]] }])!;
    expect(inserted[1]!.signature).toBe(true);
    expect(hasSignatureRow(inserted)).toBe(true);
    expect(hasSignatureRow(parseEmailRows(rows()))).toBe(false);
    expect(renderEmailHtml('Hello', { ...DEFAULT_EMAIL_DESIGN, rows: inserted })).toContain('<strong>Jane</strong>');
    expect(renderEmailHtml('Hello', { ...DEFAULT_EMAIL_DESIGN, rows: inserted })).toContain('width:400px;max-width:100%');
    expect(() => parseEmailRows([{ ...rows()[0]!, signature: false }])).toThrow();
  });
  it('renders rows as tables and carries button destinations into plaintext', () => {
    const layout = parseEmailRows(rows())!;
    expect(emailRowsHtml(layout, '<p>Personalized</p>')).toContain('<td valign="top" width="50%"');
    expect(emailDesignText('Hello', { ...DEFAULT_EMAIL_DESIGN, rows: layout })).toContain('Get a quote: https://example.test/quote');
    expect(() => parseEmailRows([{ ...layout[0], columns: [[]] }])).toThrow('Add a Text item');
    expect(() => parseEmailRows([{ ...layout[0], columns: [[block('a', 'body'), block('b', 'body')]] }])).toThrow('exactly one');
    expect(() => parseEmailRows([{ ...layout[0], columns: [[{ ...block('a', 'body'), href: { unsafe: true } }]] }])).toThrow();
    expect(emailPlainText('Hello\n\n-- \nJane', undefined, { signatureRows: layout }))
      .toContain('Get a quote: https://example.test/quote');
  });
  it('allows signatures without a body block while preserving required template bodies and trailing links', () => {
    const layout = [{ id: 'sig', background: '#ffffff', columns: [[
      { ...block('text', 'text'), document: documentFromText('Agency team') },
    ]] }];
    expect(() => parseEmailRows(layout)).toThrow('Add a Text item');
    const signatureRows = parseEmailRows(layout, { allowMissingBody: true })!;
    const formatting = { signatureRows, signatureDocument: documentFromText('Agency team') };
    const body = 'Hello\n\n-- \nAgency team\nhttps://example.test';
    expect(emailPlainText(body, undefined, formatting)).toContain('Agency team\nhttps://example.test');
    const html = renderEmailHtml(body, undefined, formatting);
    expect(html).toContain('Agency team');
    expect(html).toContain('href="https://example.test"');
  });
  it('renders social icons as linked badges and rejects unsafe or empty links', () => {
    const social = { ...block('social', 'social'), links: [{ network: 'linkedin' as const, href: 'https://example.test/in' }] };
    const layout = parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[block('body', 'body'), social]] }])!;
    expect(emailRowsHtml(layout, '<p>Hi</p>')).toContain('<a href="https://example.test/in" title="LinkedIn"');
    expect(emailRowsHtml(layout, '<p>Hi</p>')).toContain('font:bold 12px/28px Arial,Helvetica,sans-serif');
    expect(emailDesignText('Hi', { ...DEFAULT_EMAIL_DESIGN, rows: layout })).toContain('LinkedIn: https://example.test/in');
    for (const links of [[], [{ network: 'linkedin', href: 'javascript:alert(1)' }], [{ network: 'unknown', href: 'https://example.test' }]]) {
      expect(() => parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[block('body', 'body'), { ...social, links }]] }])).toThrow('social icon');
    }
    const placeholder = parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[block('body', 'body'), { ...social, links: [{ network: 'facebook' as const, href: '' }] }]] }])!;
    expect(emailRowsHtml(placeholder, '<p>Hi</p>')).toContain('<span title="Facebook"');
    expect(emailDesignText('Hi', { ...DEFAULT_EMAIL_DESIGN, rows: placeholder })).not.toContain('Facebook');
  });
  it('keeps item sizes and column widths and rejects invalid ones', () => {
    const sized = { ...block('body', 'body'), width: 60, height: 120, space: 24 };
    const layout = parseEmailRows([{ id: 'row', background: '#ffffff', widths: [30, 70], columns: [[sized], [{ ...block('b', 'button'), text: 'Go', href: 'https://example.test' }]] }])!;
    expect(layout[0]!.widths).toEqual([30, 70]);
    expect(layout[0]!.columns[0]![0]).toMatchObject({ width: 60, height: 120, space: 24 });
    const html = emailRowsHtml(layout, '<p>Hi</p>');
    expect(html).toContain('width="30%"');
    expect(html).toContain('height:24px');
    expect(html).toContain('height:96px;padding:12px 12px 12px 12px');
    const gapped = emailRowsHtml([{ ...layout[0]!, gap: 10, valign: 'middle', columns: [[{ ...sized, padTop: 0, space: -8 }], layout[0]!.columns[1]!] }], '<p>Hi</p>');
    expect(gapped).toContain('valign="middle"');
    expect(gapped).toContain('padding-right:10px');
    expect(gapped).toContain('margin-top:-8px');
    expect(gapped).toContain('padding:0px 12px 12px 12px');
    expect(() => parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[{ ...sized, padTop: 61 }]] }])).toThrow();
    expect(() => parseEmailRows([{ id: 'row', background: '#ffffff', gap: 50, columns: [[sized]] }])).toThrow();
    expect(() => parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[{ ...sized, space: 300 }]] }])).toThrow();
    expect(() => parseEmailRows([{ id: 'row', background: '#ffffff', widths: [30, 60], columns: [[sized], [{ ...block('b', 'button'), text: 'Go', href: 'https://example.test' }]] }])).toThrow();
    expect(parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[{ ...sized, width: 5 }]] }])![0]!.columns[0]![0]!.width).toBe(5);
    expect(() => parseEmailRows([{ id: 'row', background: '#ffffff', columns: [[{ ...sized, width: 0 }]] }])).toThrow();
  });
  it('lets spacer content shrink to zero or grow in the sent layout', () => {
    const layout = rows();
    layout[0]!.columns[0]!.push({ ...block('space', 'spacer'), padding: 0, spacerHeight: 4 });
    expect(emailRowsHtml(parseEmailRows(layout)!, 'Hi')).toContain('height:4px;line-height:4px');
    layout[0]!.columns[0]![1]!.spacerHeight = 0;
    expect(emailRowsHtml(parseEmailRows(layout)!, 'Hi')).not.toContain('height:16px');
  });
});
