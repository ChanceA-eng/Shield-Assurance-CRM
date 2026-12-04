import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { parse as parseCsv } from 'csv-parse/sync';
import mammoth from 'mammoth';
import { simpleParser } from 'mailparser';
import MsgReader from '@kenjiuno/msgreader';
import sharp from 'sharp';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import * as XLSX from 'xlsx';
import * as yauzl from 'yauzl';
import { reconstructPolicyText, type IntakePage } from './policy-document-intake';
import { makeQuoteIntakeSource, type QuoteIntakeSource } from './quote-intake-result';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_TEXT = 1500000;
const MAX_PAGES = 100;
const MAX_ITEMS = 20;
const requireFromWeb = createRequire(path.join(__dirname, '..', '..', 'package.json'));

export type QuoteReadErrorCode = 'unreadable' | 'unsupported' | 'encrypted' | 'unsafe' | 'too_large' | 'processing_failed' | 'storage_unavailable';
export class QuoteReadError extends Error {
  constructor(public readonly code: QuoteReadErrorCode, cause?: unknown) { super(code, { cause }); }
}

function extension(name: string): string {
  return path.extname(name).toLowerCase();
}

function matchesType(name: string, bytes: Buffer): boolean {
  const ext = extension(name);
  const starts = (hex: string): boolean => bytes.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));
  if (ext === '.pdf') return bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  if (ext === '.png') return starts('89504e470d0a1a0a');
  if (ext === '.jpg' || ext === '.jpeg') return starts('ffd8ff');
  if (ext === '.webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (ext === '.xlsx' || ext === '.docx') return starts('504b0304');
  if (ext === '.xls' || ext === '.msg') return starts('d0cf11e0a1b11ae1');
  if (['.txt', '.csv', '.eml'].includes(ext)) return !bytes.subarray(0, 1024).includes(0);
  return false;
}

async function validateZip(bytes: Buffer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, autoClose: true }, (error, zip) => {
      if (error || !zip) { reject(new QuoteReadError('unreadable')); return; }
      let total = 0, count = 0, done = false;
      const fail = (code: QuoteReadErrorCode): void => {
        if (done) return;
        done = true; zip.close(); reject(new QuoteReadError(code));
      };
      zip.on('error', () => fail('unreadable'));
      zip.on('entry', (entry: yauzl.Entry) => {
        count += 1; total += entry.uncompressedSize;
        if ((entry.generalPurposeBitFlag & 1) !== 0) { fail('encrypted'); return; }
        if (count > 2000 || total > 50 * 1024 * 1024) { fail('too_large'); return; }
        zip.readEntry();
      });
      zip.on('end', () => { if (!done) { done = true; resolve(); } });
      zip.readEntry();
    });
  });
}

function textPage(text: string, number = 1): IntakePage {
  if (text.length > MAX_TEXT) throw new QuoteReadError('too_large');
  return { page: number, text, method: 'text', confidence: null };
}

function decodeText(bytes: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''); }
  catch { throw new QuoteReadError('unreadable'); }
}

export async function readQuoteSources(name: string, bytes: Buffer): Promise<QuoteIntakeSource[]> {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new QuoteReadError('too_large');
  let ocr: Worker | null = null;
  const recognize = async (image: Buffer, number: number): Promise<IntakePage> => {
    if (!ocr) {
      const language = requireFromWeb('@tesseract.js-data/eng') as { langPath: string };
      ocr = await createWorker('eng', OEM.LSTM_ONLY, { langPath: language.langPath, cacheMethod: 'none' });
    }
    const result = await ocr.recognize(image, {}, { text: true, blocks: true });
    const items = result.data.blocks?.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words.map((word) => ({
      text: word.text, x: word.bbox.x0, y: -line.baseline.y0,
      width: word.bbox.x1 - word.bbox.x0, height: line.bbox.y1 - line.bbox.y0,
    })))));
    const layout = items?.length ? reconstructPolicyText(items, 8) : undefined;
    return { page: number, text: layout?.text ?? result.data.text.trim(), method: 'ocr', confidence: result.data.confidence,
      ...(layout ? { layout: layout.layout } : {}) };
  };
  const readOne = async (fileName: string, data: Buffer): Promise<{ pages: IntakePage[]; warnings: string[] }> => {
    if (!data.length || data.length > MAX_BYTES) throw new QuoteReadError('too_large');
    if (!matchesType(fileName, data)) throw new QuoteReadError('unsupported');
    const ext = extension(fileName);
    if (ext === '.pdf') {
      const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const root = path.dirname(requireFromWeb.resolve('pdfjs-dist/package.json'));
      const loading = pdf.getDocument({ data: new Uint8Array(data), verbosity: 0,
        cMapUrl: `${path.join(root, 'cmaps')}/`, cMapPacked: true,
        standardFontDataUrl: `${path.join(root, 'standard_fonts')}/`,
        wasmUrl: `${path.join(root, 'wasm')}/` });
      try {
        const document = await loading.promise;
        if (document.numPages > MAX_PAGES) throw new QuoteReadError('too_large');
        const pages: IntakePage[] = [];
        for (let index = 1; index <= document.numPages; index += 1) {
          const page = await document.getPage(index);
          try {
            const content = await page.getTextContent();
            const items = content.items.flatMap((item) => 'str' in item ? [{
              text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: Math.max(1, item.height),
            }] : []);
            const native = reconstructPolicyText(items);
            let needsOcr = native.text.replace(/\s/g, '').length < 40;
            if (!needsOcr) {
              const operations = await page.getOperatorList();
              const viewport = page.getViewport({ scale: 1 });
              const stack: number[] = [];
              let area = 1;
              for (const [i, operation] of operations.fnArray.entries()) {
                if (operation === pdf.OPS.save) stack.push(area);
                else if (operation === pdf.OPS.restore) area = stack.pop() ?? 1;
                else if (operation === pdf.OPS.transform) {
                  const [a, b, c, d]: unknown[] = operations.argsArray[i];
                  if ([a, b, c, d].every((v) => typeof v === 'number')
                    && typeof a === 'number' && typeof b === 'number' && typeof c === 'number' && typeof d === 'number') area *= Math.abs(a * d - b * c);
                } else if ([pdf.OPS.paintImageXObject, pdf.OPS.paintInlineImageXObject].includes(operation)
                  && area >= viewport.width * viewport.height * 0.2) { needsOcr = true; break; }
              }
            }
            if (needsOcr) {
              const viewport = page.getViewport({ scale: 2 });
              if (viewport.width * viewport.height > 16000000) throw new QuoteReadError('too_large');
              const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
              // PDF.js uses browser canvas types even when rendering with its supported Node canvas.
              const context = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
              await page.render({ canvas: null, canvasContext: context, viewport }).promise;
              pages.push(await recognize(canvas.toBuffer('image/png'), index));
            } else pages.push({ page: index, text: native.text, layout: native.layout, method: 'text', confidence: null });
          } finally { page.cleanup(); }
        }
        return { pages, warnings: [] };
      } catch (error) {
        if (error instanceof QuoteReadError) throw error;
        if (error instanceof Error && error.name === 'PasswordException') throw new QuoteReadError('encrypted');
        throw new QuoteReadError('unreadable');
      } finally { await loading.destroy(); }
    }
    if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      const metadata = await sharp(data, { limitInputPixels: 16000000 }).metadata();
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > 16000000) throw new QuoteReadError('too_large');
      return { pages: [await recognize(data, 1)], warnings: [] };
    }
    if (ext === '.docx') {
      await validateZip(data);
      const result = await mammoth.extractRawText({ buffer: data });
      if (result.messages.some((item) => item.type === 'error')) throw new QuoteReadError('unreadable');
      return { pages: [textPage(result.value)], warnings: ['Review the original for embedded images and formatting.'] };
    }
    if (ext === '.xlsx' || ext === '.xls') {
      if (ext === '.xlsx') await validateZip(data);
      const workbook = XLSX.read(data, { type: 'buffer', cellFormula: false, bookVBA: false });
      if (workbook.SheetNames.length > MAX_PAGES) throw new QuoteReadError('too_large');
      const pages = workbook.SheetNames.map((sheetName, index) => {
        const sheet = workbook.Sheets[sheetName];
        const range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null;
        if (range && (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) > 100000) throw new QuoteReadError('too_large');
        const rows = XLSX.utils.sheet_to_json<Array<string | number | boolean>>(sheet, { header: 1, raw: false, defval: '' });
        return textPage(rows.map((row) => row.map(String).join('  ')).join('\n'), index + 1);
      });
      return { pages, warnings: [] };
    }
    if (ext === '.csv') {
      const rows: string[][] = parseCsv(decodeText(data), { bom: true, relax_column_count: true, skip_empty_lines: true });
      if (rows.length > 100000 || rows.reduce((sum, row) => sum + row.length, 0) > 100000) throw new QuoteReadError('too_large');
      return { pages: [textPage(rows.map((row) => row.join('  ')).join('\n'))], warnings: [] };
    }
    if (ext === '.txt') return { pages: [textPage(decodeText(data))], warnings: [] };
    throw new QuoteReadError('unsupported');
  };
  try {
    if (!matchesType(name, bytes)) throw new QuoteReadError('unsupported');
    const ext = extension(name);
    const sources: QuoteIntakeSource[] = [];
    if (ext === '.eml' || ext === '.msg') {
      let body = '';
      let attachments: Array<{ name: string; content: Buffer }> = [];
      if (ext === '.eml') {
        const message = await simpleParser(bytes, { skipImageLinks: true });
        body = message.text ?? '';
        attachments = message.attachments.filter((item) => item.contentDisposition !== 'inline')
          .map((item, index) => ({ name: item.filename ?? `Attachment ${index + 1}`, content: item.content }));
      } else {
        const reader = new MsgReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        const message = reader.getFileData();
        if ('error' in message && message.error) throw new QuoteReadError('unreadable');
        body = message.body ?? '';
        attachments = (message.attachments ?? []).map((item, index) => {
          const attachment = reader.getAttachment(item);
          return { name: attachment.fileName ?? `Attachment ${index + 1}`, content: Buffer.from(attachment.content) };
        });
      }
      if (attachments.length > MAX_ITEMS || attachments.reduce((sum, item) => sum + item.content.length, 0) > MAX_BYTES) throw new QuoteReadError('too_large');
      if (body.trim()) sources.push(makeQuoteIntakeSource('Email body', [textPage(body)],
        attachments.length ? ['Review the email body alongside its attachments before saving.'] : []));
      for (const attachment of attachments) {
        try {
          const result = await readOne(attachment.name, attachment.content);
          sources.push(makeQuoteIntakeSource(attachment.name, result.pages, result.warnings));
        } catch (error) {
          if (!(error instanceof QuoteReadError) || !['unsupported', 'encrypted', 'unreadable'].includes(error.code)) throw error;
          sources.push(makeQuoteIntakeSource(attachment.name, [], [`Attachment could not be read (${error.code}).`]));
        }
      }
      if (!sources.length) throw new QuoteReadError('unreadable');
    } else {
      const result = await readOne(name, bytes);
      sources.push(makeQuoteIntakeSource(name, result.pages, result.warnings));
    }
    const allPages = sources.flatMap((source) => source.pages);
    if (allPages.length > MAX_PAGES || allPages.reduce((sum, page) => sum + page.text.length, 0) > MAX_TEXT) throw new QuoteReadError('too_large');
    if (!allPages.some((page) => page.text.trim())) throw new QuoteReadError('unreadable');
    for (const source of sources) {
      if (source.pages.some((page) => !page.text.trim() || (page.method === 'ocr' && (page.confidence ?? 0) < 70))) {
        source.warnings.push('One or more pages were blank or had low OCR confidence.');
        source.quote = null; source.quote_id = null;
      }
    }
    return sources;
  } catch (error) {
    if (error instanceof QuoteReadError) throw error;
    throw new QuoteReadError('processing_failed', error);
  } finally {
    if (ocr) await ocr.terminate();
  }
}
