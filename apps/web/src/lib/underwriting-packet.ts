import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface UnderwritingPacketSource {
  generatedAt: string;
  generatedBy: string;
  account: {
    name: string;
    type: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    source: string | null;
    intakeDetails: unknown;
  };
  policies: Array<{
    carrier: string | null;
    line: string | null;
    policyNumber: string | null;
    status: string | null;
    effective: string | null;
    expiration: string | null;
    premium: number | null;
  }>;
  assets: Array<{ title: string; type: string; details: unknown }>;
  documents: Array<{ name: string; size: number | null }>;
  missing: string[];
}

function printable(value: unknown): string {
  if (value === null || value === undefined || value === '') return '--';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(printable).filter((item) => item !== '--').join(', ') || '--';
  return Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== null && entry !== undefined && entry !== '' && (!Array.isArray(entry) || entry.length))
    .map(([key, entry]) => `${key.replace(/_/g, ' ')}: ${printable(entry)}`)
    .join('; ') || '--';
}

function pdfText(value: string): string {
  return value
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/•/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function wrapText(text: string, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const rows: string[] = [];
  let row = '';
  for (const word of words) {
    if (!row) row = word;
    else if (`${row} ${word}`.length <= max) row += ` ${word}`;
    else { rows.push(row); row = word; }
  }
  if (row) rows.push(row);
  return rows;
}

export async function renderUnderwritingSummary(source: UnderwritingPacketSource): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Underwriting Submission Summary - ${source.account.name}`);
  pdf.setAuthor('Shield Assurance CRM');
  pdf.setSubject('Underwriting pre-submission packet summary');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([612, 792]);
  let y = 748;
  const ensure = (height = 24): void => {
    if (y - height >= 42) return;
    page = pdf.addPage([612, 792]);
    y = 748;
  };
  const line = (value: string, options?: { bold?: boolean; size?: number; indent?: number; color?: ReturnType<typeof rgb> }): void => {
    const size = options?.size ?? 9.5;
    const font = options?.bold ? bold : regular;
    const rows = wrapText(pdfText(value).replace(/\r/g, ''), Math.max(30, Math.floor((500 - (options?.indent ?? 0)) / (size * 0.53))));
    for (const row of rows.length ? rows : ['']) {
      ensure(size + 4);
      page.drawText(row, { x: 50 + (options?.indent ?? 0), y, size, font, color: options?.color ?? rgb(0.12, 0.16, 0.22) });
      y -= size + 4;
    }
  };
  const section = (title: string): void => {
    ensure(34); y -= 6;
    page.drawRectangle({ x: 50, y: y - 3, width: 512, height: 22, color: rgb(0.93, 0.95, 0.97) });
    page.drawText(title.toUpperCase(), { x: 58, y: y + 3, size: 9, font: bold, color: rgb(0.03, 0.39, 0.55) });
    y -= 28;
  };

  page.drawRectangle({ x: 0, y: 714, width: 612, height: 78, color: rgb(0.03, 0.10, 0.18) });
  page.drawText('SHIELD ASSURANCE', { x: 50, y: 754, size: 11, font: bold, color: rgb(0.13, 0.66, 0.85) });
  page.drawText('UNDERWRITING SUBMISSION SUMMARY', { x: 50, y: 730, size: 17, font: bold, color: rgb(1, 1, 1) });
  y = 694;
  line(`Prepared ${source.generatedAt} by ${source.generatedBy}`, { size: 8.5, color: rgb(0.35, 0.4, 0.46) });
  line('CRM-generated underwriting brief. This is not an ACORD form or binding application.', { bold: true, size: 8.5 });

  section('Applicant');
  line(`Named insured: ${source.account.name}`);
  line(`Account type: ${source.account.type ?? '--'}`);
  line(`Phone: ${source.account.phone ?? '--'}`);
  line(`Email: ${source.account.email ?? '--'}`);
  line(`Address: ${source.account.address ?? '--'}`);
  line(`Source: ${source.account.source ?? '--'}`);
  if (printable(source.account.intakeDetails) !== '--') line(`Additional intake: ${printable(source.account.intakeDetails)}`);

  section('Coverage request and current policies');
  if (!source.policies.length) line('No policy term is recorded. Confirm requested line, limits and effective date before submission.');
  for (const [index, policy] of source.policies.entries()) {
    line(`${index + 1}. ${policy.carrier ?? 'Carrier not recorded'} · ${policy.line ?? 'Line not recorded'}`, { bold: true });
    line(`Policy: ${policy.policyNumber ?? '--'} · Status: ${policy.status ?? '--'} · Premium: ${policy.premium === null ? '--' : `$${policy.premium.toLocaleString('en-US')}`}`, { indent: 12 });
    line(`Effective: ${policy.effective ?? '--'} · Expiration: ${policy.expiration ?? '--'}`, { indent: 12 });
  }

  section('Drivers, properties and other schedules');
  if (!source.assets.length) line('No separate schedule assets are recorded on this account.');
  for (const asset of source.assets) line(`${asset.title} (${asset.type}): ${printable(asset.details)}`);

  section('Supporting documents');
  if (!source.documents.length) line('No private supporting documents were included.');
  for (const document of source.documents) line(`${document.name}${document.size === null ? '' : ` · ${Math.ceil(document.size / 1024)} KB`}`);

  section('Readiness check');
  if (!source.missing.length) line('No core readiness gaps were detected. Confirm carrier-specific requirements before sending.');
  for (const item of source.missing) line(`- ${item}`);

  return pdf.save();
}

