import { createCanvas } from '@napi-rs/canvas';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { readQuoteSources, QuoteReadError } from './quote-file-extraction';
import { reconcileQuoteAccount } from './quote-intake-result';

const text = [
  'INSURANCE QUOTE', 'Named Insured: Synthetic Example LLC', 'Carrier: Example Mutual',
  'Line of Business: Commercial Property', 'Total Quote Premium: $2,450.00',
  'Effective Date: 01/01/2027', 'Expiration Date: 01/01/2028',
].join('\n');

async function textPdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const page = document.addPage([612, 792]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  text.split('\n').forEach((line, index) => page.drawText(line, { x: 40, y: 740 - index * 25, size: 14, font }));
  return Buffer.from(await document.save());
}

function image(): Buffer {
  const canvas = createCanvas(1600, 900);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'black'; ctx.font = '32px Arial';
  text.split('\n').forEach((line, index) => ctx.fillText(line, 40, 80 + index * 90));
  return canvas.toBuffer('image/png');
}

async function scannedPdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const embedded = await document.embedPng(image());
  const page = document.addPage([800, 450]);
  page.drawImage(embedded, { x: 0, y: 0, width: 800, height: 450 });
  return Buffer.from(await document.save());
}

describe('private quote file extraction', () => {
  it('reads a native PDF and only creates a draft after account matching', async () => {
    const [source] = await readQuoteSources('synthetic.pdf', await textPdf());
    expect(source.fields.carrier?.values[0].value).toBe('Example Mutual');
    expect(source.quote?.premium).toBe(2450);
    reconcileQuoteAccount(source, 'Different account');
    expect(source.quote).toBeNull();
    expect(source.warnings).toContain('Confirm that the named insured matches this account.');
    const [matching] = await readQuoteSources('synthetic.pdf', await textPdf());
    reconcileQuoteAccount(matching, 'Synthetic Example LLC');
    expect(matching.quote?.status).toBe('draft');
  });

  it.each(['image', 'scanned PDF'] as const)('runs local OCR for a synthetic %s', async (kind) => {
    const [source] = kind === 'image' ? await readQuoteSources('synthetic.png', image())
      : await readQuoteSources('synthetic.pdf', await scannedPdf());
    expect(source.pages[0].method).toBe('ocr');
    expect(source.pages[0].text).toMatch(/Example\s+Mutual/i);
    expect(source.fields.carrier?.values[0].value).toMatch(/Example Mutual/i);
  }, 120000);

  it('reads spreadsheet and CSV values without requiring agents to reformat them', async () => {
    const rows = text.split('\n').map((line) => line.split(/:\s*/));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Quote');
    const xlsx: Buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const xls: Buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xls' });
    const csv = Buffer.from(rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n'));
    for (const [name, data] of [['quote.xlsx', xlsx], ['quote.xls', xls], ['quote.csv', csv]] as const) {
      const [source] = await readQuoteSources(name, data);
      expect(source.fields.carrier?.values[0].value, name).toBe('Example Mutual');
      expect(source.fields.premium?.values[0].value, name).toBe('2450.00');
    }
  });

  it('reads DOCX text while making its image limitation visible', async () => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${text.split('\n').map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
    const [source] = await readQuoteSources('quote.docx', await zip.generateAsync({ type: 'nodebuffer' }));
    expect(source.fields.carrier?.values[0].value).toBe('Example Mutual');
    expect(source.warnings.some((warning) => warning.includes('embedded images'))).toBe(true);
    expect(source.quote).toBeNull();
  });

  it('keeps an email body and separate quote attachments separate', async () => {
    const pdf = await textPdf();
    const email = Buffer.from([
      'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="test-boundary"', '',
      '--test-boundary', 'Content-Type: text/plain', '', 'Please review these two options.',
      ...[1, 2].flatMap((n) => ['--test-boundary', 'Content-Type: application/pdf',
        `Content-Disposition: attachment; filename="option${n}.pdf"`, 'Content-Transfer-Encoding: base64', '', pdf.toString('base64')]),
      '--test-boundary--', '',
    ].join('\r\n'));
    const sources = await readQuoteSources('quote.eml', email);
    expect(sources.map((source) => source.source_name)).toEqual(['Email body', 'option1.pdf', 'option2.pdf']);
    expect(sources[1].fields.carrier?.values[0].value).toBe('Example Mutual');
    expect(sources[2].fields.carrier?.values[0].value).toBe('Example Mutual');
  });

  it('reads an Outlook message and its attached quote separately', async () => {
    const message = XLSX.CFB.utils.cfb_new();
    XLSX.CFB.utils.cfb_add(message, '__properties_version1.0', Buffer.alloc(32));
    XLSX.CFB.utils.cfb_add(message, '__substg1.0_1000001F', Buffer.from('Synthetic email body', 'utf16le'));
    const folder = '__attach_version1.0_#00000000/';
    XLSX.CFB.utils.cfb_add(message, `${folder}__properties_version1.0`, Buffer.alloc(8));
    XLSX.CFB.utils.cfb_add(message, `${folder}__substg1.0_3707001F`, Buffer.from('quote.txt', 'utf16le'));
    XLSX.CFB.utils.cfb_add(message, `${folder}__substg1.0_37010102`, Buffer.from(text));
    const bytes: Buffer = XLSX.CFB.write(message, { type: 'buffer' });
    const sources = await readQuoteSources('synthetic.msg', bytes);
    expect(sources.map((source) => source.source_name)).toEqual(['Email body', 'quote.txt']);
    expect(sources[1].fields.carrier?.values[0].value).toBe('Example Mutual');
  });

  it('rejects mislabeled input and does not invent a quote from missing data', async () => {
    await expect(readQuoteSources('fake.pdf', Buffer.from('not a pdf'))).rejects.toMatchObject({ code: 'unsupported' });
    await expect(readQuoteSources('empty.txt', Buffer.from(''))).rejects.toBeInstanceOf(QuoteReadError);
    const [source] = await readQuoteSources('missing.txt', Buffer.from('INSURANCE QUOTE\nCarrier: Example Mutual'));
    expect(source.quote).toBeNull();
    expect(source.warnings.join(' ')).toContain('premium');
  });
});
