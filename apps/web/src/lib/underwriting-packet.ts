import { PDFDocument, PDFPage, PDFFont, StandardFonts, rgb } from 'pdf-lib';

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
    coverage: unknown;
  }>;
  assets: Array<{ title: string; type: string; details: unknown }>;
  documents: Array<{ name: string; size: number | null }>;
  missing: string[];
}

type RecordValue = Record<string, unknown>;
const INK = rgb(0.08, 0.12, 0.18);
const MUTED = rgb(0.33, 0.38, 0.44);
const BORDER = rgb(0.67, 0.72, 0.77);
const FILL = rgb(0.94, 0.96, 0.97);
const NAVY = rgb(0.04, 0.12, 0.22);
const CYAN = rgb(0.03, 0.47, 0.68);
const WARNING = rgb(0.65, 0.31, 0.04);

function record(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
}
function scalar(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}
function findValue(value: unknown, keys: string[]): string {
  const root = record(value);
  for (const key of keys) {
    const direct = scalar(root[key]);
    if (direct) return direct;
  }
  for (const nested of Object.values(root)) {
    if (!nested || typeof nested !== 'object') continue;
    const found = findValue(nested, keys);
    if (found) return found;
  }
  return '';
}
function firstDate(value: unknown): string {
  const text = scalar(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(`${text}T12:00:00-07:00`);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Phoenix', month: '2-digit', day: '2-digit', year: 'numeric',
    }).format(date) : text;
  }
  return text || 'Missing';
}
function generatedDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Phoenix', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(date) + ' Arizona' : value;
}
function phone(value: string | null): string {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : value || 'Missing';
}
function money(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return 'Missing';
  return `$${Number(value).toLocaleString('en-US')}`;
}
function human(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}
function formattedAddress(value: string | null): string {
  const address = value?.trim() ?? '';
  if (!address) return 'Missing - street, city, state and ZIP';
  const complete = /\b\d{5}(?:-\d{4})?\b/.test(address) && /\b[A-Z]{2}\b/.test(address)
    && address.split(',').filter(Boolean).length >= 3;
  return complete ? address : `${address} (Missing city / state / ZIP)`;
}
function pdfText(value: string): string {
  return value.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/•/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}
function labelOrMissing(value: unknown, max = 300): string {
  const text = scalar(value);
  return text ? text.slice(0, max) : 'Missing';
}
function wrap(font: PDFFont, value: string, size: number, width: number): string[] {
  const safe = pdfText(value);
  const lines: string[] = [];
  for (const paragraph of safe.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let row = '';
    for (const word of words) {
      const next = row ? `${row} ${word}` : word;
      if (row && font.widthOfTextAtSize(next, size) > width) { lines.push(row); row = word; }
      else row = next;
    }
    if (row) lines.push(row);
  }
  return lines.length ? lines : ['Missing'];
}

class Worksheet {
  readonly doc: PDFDocument;
  readonly regular: PDFFont;
  readonly bold: PDFFont;
  page: PDFPage | null = null;
  y = 0;
  pageNumber = 0;
  accountName: string;

  constructor(doc: PDFDocument, regular: PDFFont, bold: PDFFont, accountName: string) {
    this.doc = doc; this.regular = regular; this.bold = bold; this.accountName = accountName;
    this.newPage();
  }
  newPage(): void {
    if (this.page) this.footer();
    this.page = this.doc.addPage([612, 792]);
    this.pageNumber += 1;
    this.header();
    this.y = 708;
  }
  ensure(height: number): void {
    if (this.y - height < 44) this.newPage();
  }
  header(): void {
    const page = this.page!;
    page.drawRectangle({ x: 0, y: 724, width: 612, height: 68, color: NAVY });
    page.drawText('SHIELD ASSURANCE', { x: 36, y: 764, font: this.bold, size: 10, color: rgb(0.13, 0.68, 0.86) });
    page.drawText('UNDERWRITING WORKSHEET', { x: 36, y: 741, font: this.bold, size: 17, color: rgb(1, 1, 1) });
    page.drawText('Agency submission brief - not an ACORD form', { x: 330, y: 741, font: this.regular, size: 8.2, color: rgb(0.82, 0.88, 0.93) });
  }
  footer(): void {
    const page = this.page!;
    page.drawLine({ start: { x: 36, y: 34 }, end: { x: 576, y: 34 }, color: BORDER, thickness: 0.6 });
    page.drawText(`Shield Assurance - Internal Submission Worksheet (Non-ACORD) | ${this.accountName.slice(0, 52)}`,
      { x: 36, y: 20, font: this.regular, size: 7.2, color: MUTED });
    page.drawText(`Page ${this.pageNumber}`, { x: 535, y: 20, font: this.regular, size: 7.2, color: MUTED });
  }
  finish(): void { if (this.page) this.footer(); }
  section(title: string, subtitle?: string): void {
    this.ensure(subtitle ? 42 : 34);
    const y = this.y;
    this.page!.drawRectangle({ x: 36, y: y - 20, width: 540, height: 24, color: NAVY });
    this.page!.drawText(pdfText(title.toUpperCase()), { x: 44, y: y - 13, font: this.bold, size: 9, color: rgb(1, 1, 1) });
    this.y -= 26;
    if (subtitle) {
      this.page!.drawText(pdfText(subtitle), { x: 40, y: this.y - 9, font: this.regular, size: 7.5, color: MUTED });
      this.y -= 15;
    }
  }
  grid(rows: Array<[string, unknown, string, unknown]>, options?: { labelWidth?: number }): void {
    const x = 36, width = 540, labelWidth = options?.labelWidth ?? 78;
    const valueWidth = width / 2 - labelWidth;
    for (const row of rows) {
      const values = [labelOrMissing(row[1], 500), labelOrMissing(row[3], 500)];
      const heights = values.map((value) => Math.max(22, wrap(this.regular, value, 8.2, valueWidth - 10).length * 10 + 8));
      const height = Math.max(...heights);
      this.ensure(height);
      const top = this.y;
      for (let side = 0; side < 2; side += 1) {
        const start = x + side * width / 2;
        this.page!.drawRectangle({ x: start, y: top - height, width: width / 2, height, borderColor: BORDER, borderWidth: 0.6 });
        this.page!.drawRectangle({ x: start, y: top - height, width: labelWidth, height, color: FILL, borderColor: BORDER, borderWidth: 0.6 });
        this.page!.drawText(pdfText(side === 0 ? row[0] : row[2]).toUpperCase(),
          { x: start + 5, y: top - 13, font: this.bold, size: 6.5, color: MUTED });
        wrap(this.regular, values[side], 8.2, valueWidth - 10).forEach((line, index) => {
          this.page!.drawText(line, { x: start + labelWidth + 5, y: top - 13 - index * 10, font: this.regular, size: 8.2,
            color: values[side] === 'Missing' ? WARNING : INK });
        });
      }
      this.y -= height;
    }
  }
  table(headers: string[], widths: number[], rows: string[][], minimumRows = 0): void {
    const drawHeader = (): void => {
      this.ensure(24);
      let x = 36;
      this.page!.drawRectangle({ x, y: this.y - 22, width: 540, height: 22, color: FILL, borderColor: BORDER, borderWidth: 0.7 });
      headers.forEach((header, index) => {
        this.page!.drawText(pdfText(header.toUpperCase()), { x: x + 4, y: this.y - 14, font: this.bold, size: 6.6, color: MUTED });
        if (index) this.page!.drawLine({ start: { x, y: this.y }, end: { x, y: this.y - 22 }, color: BORDER, thickness: 0.6 });
        x += widths[index]!;
      });
      this.y -= 22;
    };
    drawHeader();
    const allRows = rows.length ? rows : Array.from({ length: Math.max(1, minimumRows) }, () => headers.map(() => 'Missing'));
    for (const row of allRows) {
      const wrapped = row.map((value, index) => wrap(this.regular, value || 'Missing', 7.7, widths[index]! - 8));
      const height = Math.max(22, ...wrapped.map((lines) => lines.length * 9 + 7));
      if (this.y - height < 44) { this.newPage(); drawHeader(); }
      let x = 36;
      this.page!.drawRectangle({ x, y: this.y - height, width: 540, height, borderColor: BORDER, borderWidth: 0.6 });
      wrapped.forEach((lines, index) => {
        lines.forEach((line, lineIndex) => this.page!.drawText(line, { x: x + 4, y: this.y - 12 - lineIndex * 9,
          font: index === 0 ? this.bold : this.regular, size: 7.7, color: line === 'Missing' ? WARNING : INK }));
        if (index) this.page!.drawLine({ start: { x, y: this.y }, end: { x, y: this.y - height }, color: BORDER, thickness: 0.5 });
        x += widths[index]!;
      });
      this.y -= height;
    }
  }
  paragraph(value: string, options?: { warning?: boolean; bold?: boolean }): void {
    const size = options?.warning ? 8.4 : 8;
    for (const line of wrap(options?.bold ? this.bold : this.regular, value, size, 528)) {
      this.ensure(12);
      this.page!.drawText(line, { x: 42, y: this.y - 10, font: options?.bold ? this.bold : this.regular, size,
        color: options?.warning ? WARNING : INK });
      this.y -= 11;
    }
  }
}

function lineLabel(value: string | null): string {
  const line = String(value ?? '').toLowerCase();
  if (/commercial.*auto|business.*auto|truck/.test(line)) return 'Commercial Auto';
  if (/auto/.test(line)) return 'Personal Auto';
  if (/home|dwelling|homeowner|renter|condo|landlord/.test(line)) return 'Property';
  return value || 'Other Coverage';
}
function coverageRows(policy: UnderwritingPacketSource['policies'][number]): string[][] {
  const detail = record(policy.coverage);
  const limits = record(detail.limits);
  const coverages = Array.isArray(detail.coverages) ? detail.coverages : [];
  const named: string[] = [];
  if (!coverages.length) {
    for (const [key, value] of Object.entries({ ...limits, ...detail })) {
      if (/liability|collision|comprehensive|medical|motorist|physical|towing|deductible/i.test(key) && scalar(value)) {
        named.push(`${human(key)}: ${scalar(value)}`);
      }
    }
  }
  const rows = coverages.flatMap((entry) => {
    const item = record(entry);
    return [[labelOrMissing(item.name ?? item.coverage), labelOrMissing(item.scope), labelOrMissing(item.limit), labelOrMissing(item.deductible)]];
  });
  if (rows.length) return rows;
  if (named.length) return named.map((item) => [item, 'See notes', 'Missing / Unverified', 'Missing / Unverified']);
  const line = lineLabel(policy.line);
  if (line === 'Commercial Auto' || line === 'Personal Auto') {
    return [
      ['Liability', 'Scope not recorded', 'Missing / Unverified', 'Missing / Unverified'],
      ['Uninsured / Underinsured Motorist', 'Scope not recorded', 'Missing / Unverified', 'Missing / Unverified'],
      ['Comprehensive / Specified Causes', 'Scheduled or other scope not recorded', 'Missing / Unverified', 'Missing / Unverified'],
      ['Collision', 'Scheduled or other scope not recorded', 'Missing / Unverified', 'Missing / Unverified'],
    ];
  }
  if (line === 'Property') return [
    ['Dwelling / building', 'Property schedule', 'Missing / Unverified', 'Missing / Unverified'],
    ['Personal property / contents', 'Property schedule', 'Missing / Unverified', 'Missing / Unverified'],
    ['Personal / premises liability', 'Policy scope not recorded', 'Missing / Unverified', 'Missing / Unverified'],
    ['Loss of use / business income', 'Policy scope not recorded', 'Missing / Unverified', 'Missing / Unverified'],
  ];
  return [['Coverage', 'Scope not recorded', 'Missing / Unverified', 'Missing / Unverified']];
}
function scheduleRows(kind: string, details: unknown): string[][] {
  const data = record(details);
  if (kind.includes('driver')) return [[
    findValue(data, ['name', 'driver_name']) || 'Missing',
    findValue(data, ['dob', 'date_of_birth']) ? firstDate(findValue(data, ['dob', 'date_of_birth'])) : 'Missing / Unverified',
    findValue(data, ['license_number']) || 'Missing',
    findValue(data, ['license_state']) || 'Missing',
    findValue(data, ['relationship']) || 'Missing',
  ]];
  if (kind.includes('vehicle')) return [[
    [findValue(data, ['year']), findValue(data, ['make']), findValue(data, ['model'])].filter(Boolean).join(' ') || 'Missing',
    findValue(data, ['vin']) || 'Missing',
    findValue(data, ['address', 'garaging_address']) || 'Missing',
    findValue(data, ['use', 'vehicle_type']) || 'Missing',
    findValue(data, ['ownership']) || 'Missing',
  ]];
  return [[
    findValue(data, ['address', 'location']) || 'Missing',
    findValue(data, ['year_built']) || 'Missing',
    findValue(data, ['construction']) || 'Missing',
    findValue(data, ['roof', 'roof_type']) || 'Missing',
    findValue(data, ['use']) || 'Missing',
  ]];
}

export async function renderUnderwritingSummary(source: UnderwritingPacketSource): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Underwriting Submission Worksheet - ${source.account.name}`);
  pdf.setAuthor('Shield Assurance CRM');
  pdf.setSubject('Agency submission brief - not an ACORD form');
  const worksheet = new Worksheet(
    pdf, await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold), source.account.name,
  );
  worksheet.grid([
    ['Generated', generatedDate(source.generatedAt), 'Prepared by', source.account.name ? source.generatedBy : 'Missing'],
    ['Named insured', source.account.name, 'Account type', source.account.type && source.account.type !== 'unknown' ? human(source.account.type) : 'Missing / Unverified'],
    ['Phone', phone(source.account.phone), 'Email', source.account.email || 'Missing'],
    ['Mailing / risk address', formattedAddress(source.account.address), 'Source', source.account.source || 'Missing'],
  ]);

  worksheet.section('Policy / submission overview');
  worksheet.table(['Carrier', 'Line of business', 'Policy / submission #', 'Term', 'Premium'], [112, 112, 112, 112, 92],
    source.policies.map((policy) => [
      policy.carrier || 'Missing',
      lineLabel(policy.line),
      policy.policyNumber || 'Missing',
      `${firstDate(policy.effective)} - ${firstDate(policy.expiration)}`,
      money(policy.premium),
    ]));

  for (const policy of source.policies.slice(0, 8)) {
    worksheet.section(`${lineLabel(policy.line)} coverage and limits`, 'Use readable scope labels; no unsupported symbol codes are assumed.');
    worksheet.grid([
      ['Carrier', policy.carrier || 'Missing', 'Status', policy.status || 'Missing'],
      ['Effective', firstDate(policy.effective), 'Expiration', firstDate(policy.expiration)],
    ], { labelWidth: 68 });
    worksheet.table(['Coverage', 'Scope / covered autos', 'Limit', 'Deductible'], [126, 198, 116, 100], coverageRows(policy));
    const auto = /auto|truck/.test(String(policy.line ?? '').toLowerCase());
    if (auto) {
      worksheet.section('Hired / non-owned and remarks');
      worksheet.grid([
        ['Hired / borrowed', findValue(policy.coverage, ['hired_borrowed', 'hired_liability', 'cost_of_hire']) || 'Missing / Unverified', 'States', findValue(policy.coverage, ['states']) || 'Missing / Unverified'],
        ['Non-owned', findValue(policy.coverage, ['non_owned']) || 'Missing / Unverified', 'Coverage basis', findValue(policy.coverage, ['coverage_basis']) || 'Missing / Unverified'],
      ]);
    }
  }

  const drivers = source.assets.filter((asset) => /driver/.test(asset.type.toLowerCase()));
  if (drivers.length) {
    worksheet.section('Driver schedule');
    worksheet.table(['Driver', 'DOB', 'License #', 'State', 'Relationship'], [126, 86, 126, 64, 138],
      drivers.flatMap((driver) => scheduleRows(driver.type, driver.details)));
  } else if (source.policies.some((policy) => /auto/.test(String(policy.line).toLowerCase()))) {
    worksheet.section('Driver schedule');
    worksheet.table(['Driver', 'DOB', 'License #', 'State', 'Relationship'], [126, 86, 126, 64, 138], [], 1);
  }

  const vehicles = source.assets.filter((asset) => /vehicle|auto|trailer/.test(asset.type.toLowerCase()));
  if (vehicles.length) {
    worksheet.section('Vehicle schedule');
    worksheet.table(['Year / make / model', 'VIN', 'Garaging address', 'Use / type', 'Ownership'], [120, 112, 148, 92, 68],
      vehicles.flatMap((vehicle) => scheduleRows(vehicle.type, vehicle.details)));
  } else if (source.policies.some((policy) => /auto/.test(String(policy.line).toLowerCase()))) {
    worksheet.section('Vehicle schedule');
    worksheet.table(['Year / make / model', 'VIN', 'Garaging address', 'Use / type', 'Ownership'], [120, 112, 148, 92, 68], [], 1);
  }

  const properties = source.assets.filter((asset) => /property|location|home/.test(asset.type.toLowerCase()));
  if (properties.length || source.policies.some((policy) => /home|dwelling|property|renter|condo|landlord/.test(String(policy.line).toLowerCase()))) {
    worksheet.section('Property / location schedule');
    worksheet.table(['Address / location', 'Year built', 'Construction', 'Roof', 'Use'], [190, 76, 100, 86, 88],
      properties.length ? properties.flatMap((property) => scheduleRows(property.type, property.details)) : [], 1);
  }

  worksheet.section('Attachments manifest');
  worksheet.table(['Document', 'Type', 'Size', 'Status'], [276, 92, 72, 100],
    source.documents.length ? source.documents.map((document) => {
      const extension = document.name.split('.').pop()?.toUpperCase() || 'OTHER';
      return [document.name, extension, document.size === null ? 'Unknown' : `${Math.ceil(document.size / 1024)} KB`, 'Included'];
    }) : [['No supporting documents selected', 'Missing', 'Missing', 'Required / Missing']], 1);

  worksheet.section('Readiness / missing information');
  worksheet.paragraph(source.missing.length
    ? `INCOMPLETE / MISSING INFO - ${source.missing.length} item${source.missing.length === 1 ? '' : 's'} require review before submission.`
    : 'READY FOR REVIEW - core fields are present. Carrier-specific requirements and signatures may still apply.',
  { warning: Boolean(source.missing.length), bold: true });
  for (const item of source.missing) worksheet.paragraph(`- ${item}`, { warning: true });
  if (!source.missing.length) worksheet.paragraph('Verify coverage elections, signatures, loss history, and carrier-specific supplements before sending.');
  worksheet.section('Underwriter remarks');
  worksheet.table(['Remarks / submission notes'], [540], [['']]);
  worksheet.finish();
  return pdf.save();
}
