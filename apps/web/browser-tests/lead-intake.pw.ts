import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function declarationPdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const page = document.addPage();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const rows = [
    ['PERSONAL AUTO DECLARATIONS'], ['Named Insured: Alex Rivera'], ['Carrier: Example Mutual'],
    ['Policy Number: AUTO-123'], ['Effective Date: 01/01/2027'], ['Expiration Date: 07/01/2027'],
    ['Total Term Premium: $1,200.50'], ['DEDUCTIBLES'], ['Comprehensive: $500'], ['Collision: $1,000'],
    ['VEHICLE SCHEDULE'], ['YEAR', 'MAKE', 'MODEL', 'VIN'],
    ['2023', 'Ford', 'Transit', '1FTBW2CM5PKA00001'], ['DRIVER SCHEDULE'], ['Alex Rivera'],
  ];
  rows.forEach((row, index) => row.forEach((text, column) => page.drawText(text, {
    x: [40, 100, 180, 330][column], y: 790 - index * 24, size: 11, font,
  })));
  return Buffer.from(await document.save());
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { process: { env: {} } }); });
  await page.route('**/api/leads/intake?**', (route) => route.fulfill({ json: { matches: new URL(route.request().url()).searchParams.get('phone')?.replace(/\D/g, '') === '5205550199'
    ? [{ id: 'existing', type: 'lead', full_name: 'Existing Lead', match: ['phone'] }] : [] } }));
  await page.route('**/api/leads/intake/address', async (route) => {
    const body = route.request().postDataJSON() as { action: string };
    return route.fulfill({ json: body.action === 'suggest'
      ? { suggestions: [{ id: 'ChIJ1234567890', label: '123 Example St, Tucson, AZ 85701' }] }
      : { street: '123 Example St', city: 'Tucson', state: 'AZ', zip: '85701' } });
  });
  await page.goto('/browser-tests/lead-intake-harness.html');
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example St');
  await dialog.getByLabel('City *', { exact: true }).fill('Tucson');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
});

test('formats phone, warns about duplicates, and fills the selected address', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  const phone = dialog.getByLabel('Phone *');
  await phone.fill('5205550199');
  await expect(phone).toHaveValue('(520) 555-0199');
  await expect(dialog.getByText('Possible existing record', { exact: false })).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example');
  await expect(dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' })).toBeHidden();
  await dialog.getByRole('combobox', { name: 'Home street address' }).press('ArrowDown');
  await dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' }).click();
  await expect(dialog.getByLabel('City *', { exact: true })).toHaveValue('Tucson');
  await expect(dialog.getByRole('combobox', { name: 'State *', exact: true })).toHaveValue('AZ');
  await expect(dialog.getByLabel('ZIP *', { exact: true })).toHaveValue('85701');
});

test('keeps quick intake, coverage details, script and actions usable', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('**/api/leads/intake', async (route) => {
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201, json: { id: 'new-lead' } });
  });

  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await expect(dialog.getByLabel('Date of birth', { exact: true })).toBeHidden();
  await expect(dialog.getByText('Drivers (0)')).toHaveCount(0);
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await expect(dialog.getByText('Drivers (1)')).toBeVisible();
  await expect(dialog.getByText('Vehicles (1)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Call script', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Live call script' })).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Save as Lead' });
  const before = await save.boundingBox();
  await dialog.getByLabel('Follow-up').selectOption('2');
  const after = await save.boundingBox();
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
  await save.click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ follow_up_days: 2, intake: { vehicles: [], coverages: ['auto'] } });
});

test('allows the required call information to be saved without coverage details', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('**/api/leads/intake', async (route) => {
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201, json: { id: 'new-lead' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ intake: { coverages: [], vehicles: [], drivers: [], properties: [] } });
});

test('preserves searchable applicant details and shows property fields on selection', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Industry', exact: true }).fill('Healthcare practitioners');
  await dialog.getByRole('option', { name: 'Healthcare practitioners & technicians', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Occupation', exact: true }).fill('Registered Nurses');
  await dialog.getByRole('option', { name: 'Registered Nurses', exact: true }).click();
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Occupation', exact: true })).toHaveValue('Registered Nurses');
  await dialog.getByRole('button', { name: 'Homeowners', exact: true }).click();
  await expect(dialog.getByText('Properties (1)')).toBeVisible();
  await expect(dialog.getByLabel('Property 1 address')).toBeVisible();
});

test('requires a complete address but keeps quote information optional', async ({ page }) => {
  let saves = 0;
  await page.route('**/api/leads/intake', (route) => { saves++; return route.fulfill({ status: 201, json: { id: 'new-lead' } }); });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  expect(saves).toBe(0);
  await expect(dialog.getByLabel('ZIP *', { exact: true })).toBeFocused();
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => saves).toBe(1);
});

test('saves structured household, mileage, history and permission evidence', async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route('**/api/leads/intake', (route) => {
    submitted = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { id: 'new-lead' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Manual vehicle entry' }).check();
  await dialog.getByLabel('Make', { exact: true }).fill('Honda');
  await dialog.getByText('Mileage, garaging & lienholder (optional)', { exact: true }).click();
  await dialog.getByLabel('Vehicle 1 Annual mileage', { exact: true }).fill('12000');
  await dialog.getByText('Household & co-applicants (optional)', { exact: true }).click();
  await dialog.getByRole('button', { name: '+ Add household member', exact: true }).click();
  await dialog.getByLabel('Household member 1 Full name', { exact: true }).fill('Other Caller');
  await dialog.getByText('Claims & driving history (optional)', { exact: true }).click();
  await dialog.getByLabel('Any claims in last 5 years (paid or unpaid)?', { exact: true }).selectOption('Yes');
  await dialog.getByRole('button', { name: '+ Add claim', exact: true }).click();
  await dialog.getByLabel('Claim 1 Loss / claim description', { exact: true }).fill('Wind damage');
  await dialog.getByText('Permission evidence (optional)', { exact: true }).click();
  await expect(dialog.getByLabel('SMS permission confirmed', { exact: true })).toHaveValue('');
  await dialog.getByLabel('SMS permission confirmed', { exact: true }).selectOption('Yes');
  await dialog.getByLabel('Authorization source / evidence reference', { exact: true }).fill('Signed form reference QA');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => submitted).toBeDefined();
  expect(submitted).toMatchObject({ intake: { vehicles: [{ quote_details: { annual_mileage: '12000' } }],
    quote_details: { household: [{ name: 'Other Caller' }], claims: [{ description: 'Wind damage' }],
      permissions: { sms: 'Yes', evidence: 'Signed form reference QA' } } } });
});

test('retries only the document after a saved lead has an attachment failure', async ({ page }) => {
  let saves = 0, uploads = 0, confirmations = 0;
  await page.route('**/api/leads/intake', (route) => { saves++; return route.fulfill({ status: 201, json: { id: 'saved-lead' } }); });
  await page.route('**/private-upload', (route) => { uploads++; return route.fulfill({ status: 200, json: {} }); });
  await page.route('**/api/leads/saved-lead/documents', (route) => {
    const body = route.request().postDataJSON() as { action: string };
    if (body.action === 'start') return route.fulfill({ status: 201, json: {
      upload: { signed_url: 'http://127.0.0.1:4182/private-upload', storage_path: 'private-path', content_type: 'application/pdf' },
      file: { file_name: 'Declaration.pdf', content_type: 'application/pdf', file_size: 4 },
    } });
    confirmations++;
    return confirmations === 1 ? route.fulfill({ status: 500, json: { message: 'Temporary confirmation failure' } })
      : route.fulfill({ status: 201, json: { id: 'stored-document' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Attach dec page' }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'Declaration.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test') });
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect(dialog.getByRole('alert')).toContainText('lead is saved');
  await expect(dialog.getByLabel('First name *')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Retry document upload', exact: true }).click();
  await expect.poll(() => confirmations).toBe(2);
  expect(saves).toBe(1); expect(uploads).toBe(1);
});

test('keeps the script and actions visible on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('button', { name: 'Call script', exact: true }).click();
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await dialog.getByLabel('Follow-up').scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('heading', { name: 'Live call script' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save as Lead' })).toBeInViewport();
});

test('reads a real PDF privately, applies only approved replacements and attaches the original on save', async ({ page }) => {
  const pdf = await declarationPdf();
  const writes: Record<string, unknown>[] = [];
  const external: string[] = [];
  let uploaded: Buffer | null = null;
  page.on('request', (request) => { if (new URL(request.url()).origin !== new URL(page.url()).origin) external.push(request.url()); });
  await page.route('**/api/leads/intake', (route) => {
    writes.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201, json: { id: 'document-lead' } });
  });
  await page.route('**/private-upload', async (route) => {
    const body = route.request().postDataBuffer();
    if (!body) throw new Error('Missing document upload body');
    const form = await new Response(new Uint8Array(body), { headers: { 'content-type': route.request().headers()['content-type'] } }).formData();
    const file = form.get('');
    if (!file || typeof file === 'string') throw new Error('Missing uploaded original file');
    uploaded = Buffer.from(await file.arrayBuffer());
    return route.fulfill({ status: 200, json: {} });
  });
  await page.route('**/api/leads/document-lead/documents', (route) => {
    const body = route.request().postDataJSON() as { action: string };
    return route.fulfill({ status: 201, json: body.action === 'start'
      ? { upload: { signed_url: `${new URL(page.url()).origin}/private-upload`, storage_path: 'private-original', content_type: 'application/pdf' },
        file: { file_name: 'Declaration.pdf', content_type: 'application/pdf', file_size: pdf.length } }
      : { id: 'attached-original' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Manual');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('combobox', { name: 'Current carrier', exact: true }).selectOption('State Farm');
  await dialog.getByRole('button', { name: 'Attach dec page' }).click();
  await dialog.getByLabel('Declarations page', { exact: true }).setInputFiles({ name: 'Declaration.pdf', mimeType: 'application/pdf', buffer: pdf });
  await dialog.getByRole('button', { name: 'Read & suggest fields' }).click();
  const review = dialog.getByRole('region', { name: 'Declarations page review' });
  await expect(review.getByRole('checkbox', { name: 'Apply Current carrier: Example Mutual', exact: true })).toBeVisible({ timeout: 60000 });
  await expect(dialog.getByRole('combobox', { name: 'Current carrier', exact: true })).toHaveValue('State Farm');
  await expect(dialog.getByLabel('Current policy premium ($)', { exact: true })).toHaveValue('');
  await expect(review.getByRole('checkbox', { name: /Apply First name:/ })).not.toBeChecked();
  await review.getByRole('checkbox', { name: 'Apply Current carrier: Example Mutual', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Current policy number: AUTO-123', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Current policy effective date: 2027-01-01', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Current policy expiration: 2027-07-01', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Current policy premium (not annualized): 1200.50', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Current comprehensive deductible: $500', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Add requested coverage: Auto', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Add vehicle: 2023 Ford Transit 1FTBW2CM5PKA00001', exact: true }).check();
  await review.getByRole('checkbox', { name: 'Apply Add driver: Alex Rivera', exact: true }).check();
  await expect(review.getByRole('button', { name: 'Apply selected suggestions (9)' })).toBeDisabled();
  expect(writes).toHaveLength(0);
  await review.getByRole('checkbox', { name: 'I checked the selected values and replacements against the original document.', exact: true }).check();
  await review.getByRole('button', { name: 'Apply selected suggestions (9)' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Current carrier', exact: true })).toHaveValue('Example Mutual');
  await expect(dialog.getByLabel('Current policy premium ($)', { exact: true })).toHaveValue('1200.50');
  await expect(dialog.getByLabel('First name *')).toHaveValue('Manual');
  await expect(dialog.getByLabel('Last name *')).toHaveValue('Caller');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => uploaded).not.toBeNull();
  expect(uploaded).toEqual(pdf);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ intake: { contact: { first_name: 'Manual', last_name: 'Caller' }, coverages: ['auto'],
    current: { carrier: 'Example Mutual', premium: '1200.50', effective: '2027-01-01', expiration: '2027-07-01', policy_number: 'AUTO-123' },
    vehicles: [{ year: '2023', make: 'Ford', model: 'Transit', vin: '1FTBW2CM5PKA00001' }],
    drivers: [{ name: 'Alex Rivera', dob: '', license_number: '' }], quote_details: { insurance: { comprehensive: '$500' }, permissions: {} } } });
  expect(external).toEqual([]);
});

test('reports unreadable documents and can read a replacement image with real OCR', async ({ page }) => {
  test.setTimeout(90000);
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Manual');
  await dialog.getByRole('button', { name: 'Attach dec page' }).click();
  const upload = dialog.getByLabel('Declarations page', { exact: true });
  await upload.setInputFiles({ name: 'Unreadable.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 invalid') });
  await dialog.getByRole('button', { name: 'Read & suggest fields' }).click();
  const review = dialog.getByRole('region', { name: 'Declarations page review' });
  await expect(review.getByRole('alert')).toContainText('enter missing values manually or retry', { timeout: 30000 });
  await expect(dialog.getByRole('button', { name: 'Save as Lead' })).toBeEnabled();
  await expect(dialog.getByLabel('First name *')).toHaveValue('Manual');
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 400;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Missing canvas');
    context.fillStyle = 'white'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'black'; context.font = '44px Arial';
    ['DECLARATIONS', 'Carrier: Example Mutual', 'Total Premium: $1500.00'].forEach((line, index) => context.fillText(line, 60, 90 + index * 100));
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await upload.setInputFiles({ name: 'Readable.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
  await dialog.getByRole('button', { name: 'Read & suggest fields' }).click();
  await expect(review.getByRole('checkbox', { name: 'Apply Current carrier: Example Mutual', exact: true })).toBeVisible({ timeout: 60000 });
  await expect(review.getByRole('checkbox', { name: /Apply Current policy premium.*1500/ })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Current carrier', exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('First name *')).toHaveValue('Manual');
});

test('blocks saving during reading and cancellation leaves manual entry available', async ({ page }) => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/intake-engine/pdf.worker.min.mjs', async (route) => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('button', { name: 'Attach dec page' }).click();
  await dialog.getByLabel('Declarations page', { exact: true }).setInputFiles({ name: 'Declaration.pdf', mimeType: 'application/pdf', buffer: await declarationPdf() });
  await dialog.getByRole('button', { name: 'Read & suggest fields' }).click();
  await expect(dialog.getByRole('button', { name: 'Save as Lead' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel reading' }).click();
  release?.();
  await expect(dialog.getByText('Reading cancelled. Retry or enter the fields manually.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save as Lead' })).toBeEnabled();
  await expect(dialog.getByRole('combobox', { name: 'Current carrier', exact: true })).toHaveValue('');
});

test('captures optional commercial schedules and keeps exposure answers after coverage changes', async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route('**/api/leads/intake', (route) => {
    submitted = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { id: 'commercial-lead' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('tab', { name: 'Commercial lines' }).click();
  await dialog.getByLabel('Business legal name *').fill('Example Contracting LLC');
  await dialog.getByRole('combobox', { name: 'Industry *', exact: true }).fill('Construction');
  await dialog.getByRole('option', { name: 'Construction & trades', exact: true }).click();
  await dialog.getByLabel('Business type *').fill('Plumbing contractor');
  await dialog.getByLabel('First name *').fill('Example');
  await dialog.getByLabel('Last name *').fill('Owner');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Commercial property', exact: true }).click();
  await dialog.getByText('Ownership & contacts (optional)', { exact: true }).click();
  await dialog.getByRole('button', { name: '+ Add principal', exact: true }).click();
  await dialog.getByLabel('Principal 1 Principal / owner name').fill('Example Owner');
  await dialog.getByLabel('Principal 1 Ownership (%)').fill('100');
  await dialog.getByText('Work, subcontracting & COI requests (optional)', { exact: true }).click();
  await dialog.getByLabel('Residential work (%)', { exact: true }).fill('60');
  await dialog.getByLabel('Commercial work (%)', { exact: true }).fill('40');
  await dialog.getByLabel('Subcontracted work (%)', { exact: true }).fill('20');
  await dialog.getByLabel('Subcontractor COIs verified', { exact: true }).selectOption('Yes');
  await dialog.getByText('Commercial auto & drivers (optional)', { exact: true }).click();
  await dialog.getByLabel('Vehicle count', { exact: true }).fill('2');
  await dialog.getByLabel('Operating radius (miles)', { exact: true }).fill('75');
  await dialog.getByRole('button', { name: '+ Add commercial driver', exact: true }).click();
  await dialog.getByLabel('Commercial driver 1 Name').fill('Example Driver');
  await dialog.getByLabel('Commercial driver 1 License state').fill('AZ');
  await dialog.getByLabel('Commercial driver 1 CDL confirmed').selectOption('Yes');
  await dialog.getByText('Commercial property locations (optional)', { exact: true }).click();
  await dialog.getByRole('button', { name: '+ Add location', exact: true }).click();
  await dialog.getByLabel('Location 1 Location address').fill('456 Example Blvd, Mesa, AZ 85201');
  await dialog.getByLabel('Location 1 Business personal property limit ($)').fill('100000');
  await dialog.getByText("Workers' compensation (optional)", { exact: true }).click();
  await dialog.getByRole('button', { name: '+ Add wc payroll', exact: true }).click();
  await dialog.getByLabel('WC payroll 1 State').fill('AZ');
  await dialog.getByLabel('WC payroll 1 Governing class code').fill('5183');
  await dialog.getByLabel('WC payroll 1 Annual payroll ($)').fill('200000');
  await dialog.getByText('Prior insurance & losses (optional)', { exact: true }).click();
  await dialog.getByLabel('Loss runs available', { exact: true }).selectOption('Yes');
  await dialog.getByRole('button', { name: 'Commercial property', exact: true }).click();
  await expect(dialog.getByLabel('Location 1 Business personal property limit ($)')).toHaveValue('100000');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => submitted).toBeDefined();
  expect(submitted).toMatchObject({ intake: { kind: 'commercial', industry_answers: { residential_percentage: '60' },
    commercial_quote_details: { owners: [{ name: 'Example Owner', ownership: '100' }],
      trade: { residential: '60', commercial: '40', subcontracted: '20', subcontractor_coi: 'Yes' },
      drivers: [{ name: 'Example Driver', license_state: 'AZ', cdl: 'Yes' }],
      locations: [{ address: '456 Example Blvd, Mesa, AZ 85201', bpp_limit: '100000' }],
      payroll: [{ state: 'AZ', class_code: '5183', payroll: '200000' }], prior: { loss_runs: 'Yes' } } } });
});

test('retries only unconfirmed commercial attachments after saving a lead', async ({ page }) => {
  let saves = 0, secondConfirmations = 0;
  const uploaded: string[] = [];
  const starts: string[] = [];
  await page.route('**/api/leads/intake', (route) => { saves++; return route.fulfill({ status: 201, json: { id: 'commercial-saved' } }); });
  await page.route('**/private-commercial-upload?*', (route) => {
    uploaded.push(new URL(route.request().url()).searchParams.get('name') ?? '');
    return route.fulfill({ status: 200, json: {} });
  });
  await page.route('**/api/leads/commercial-saved/documents', (route) => {
    const body = route.request().postDataJSON() as { action: string; file_name: string; file_size: number; content_type: string };
    if (body.action === 'start') {
      starts.push(body.file_name);
      return route.fulfill({ status: 201, json: {
        upload: { signed_url: `http://127.0.0.1:4182/private-commercial-upload?name=${encodeURIComponent(body.file_name)}`,
          storage_path: body.file_name, content_type: body.content_type },
        file: { file_name: body.file_name, file_size: body.file_size, content_type: body.content_type },
      } });
    }
    if (body.file_name === 'drivers.csv') secondConfirmations++;
    return body.file_name === 'drivers.csv' && secondConfirmations === 1
      ? route.fulfill({ status: 500, json: { message: 'Temporary confirmation failure' } })
      : route.fulfill({ status: 201, json: { id: body.file_name } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('tab', { name: 'Commercial lines' }).click();
  await dialog.getByLabel('Business legal name *').fill('Example LLC');
  await dialog.getByRole('combobox', { name: 'Industry *', exact: true }).fill('Construction');
  await dialog.getByRole('option', { name: 'Construction & trades', exact: true }).click();
  await dialog.getByLabel('Business type *').fill('Plumbing contractor');
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByLabel('Loss runs, dec pages & schedules', { exact: true }).setInputFiles([
    { name: 'loss-run.pdf', mimeType: 'application/pdf', buffer: Buffer.from('synthetic loss run') },
    { name: 'drivers.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nExample Driver') },
  ]);
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'drivers.csv was not attached' })).toBeVisible();
  await expect(dialog.getByLabel('Business legal name *')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Retry document upload', exact: true }).click();
  await expect.poll(() => secondConfirmations).toBe(2);
  expect(saves).toBe(1);
  expect(starts).toEqual(['loss-run.pdf', 'drivers.csv']);
  expect(uploaded).toEqual(['loss-run.pdf', 'drivers.csv']);
});

test('uploads commercial submission attachments to a directly created account', async ({ page }) => {
  let destination = '', uploaded = 0, completed = 0;
  await page.route('**/api/leads/intake', (route) => {
    destination = (route.request().postDataJSON() as { destination: string }).destination;
    return route.fulfill({ status: 201, json: { id: 'commercial-account' } });
  });
  await page.route('**/account-private-upload', (route) => { uploaded++; return route.fulfill({ status: 200, json: {} }); });
  await page.route('**/api/clients/commercial-account/files/upload', (route) => route.fulfill({ status: 201, json: {
    upload: { signed_url: 'http://127.0.0.1:4182/account-private-upload', storage_path: 'private-path', content_type: 'text/csv' },
    file: { file_name: 'equipment.csv', content_type: 'text/csv', file_size: 12 },
  } }));
  await page.route('**/api/clients/commercial-account/files/upload/complete', (route) => {
    completed++; return route.fulfill({ status: 201, json: { id: 'stored-equipment' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('tab', { name: 'Commercial lines' }).click();
  await dialog.getByLabel('Business legal name *').fill('Example LLC');
  await dialog.getByRole('combobox', { name: 'Industry *', exact: true }).fill('Construction');
  await dialog.getByRole('option', { name: 'Construction & trades', exact: true }).click();
  await dialog.getByLabel('Business type *').fill('Plumbing contractor');
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByLabel('Loss runs, dec pages & schedules', { exact: true }).setInputFiles({
    name: 'equipment.csv', mimeType: 'text/csv', buffer: Buffer.from('equipment\nQA'),
  });
  await dialog.getByRole('button', { name: 'Save as Account' }).click();
  await expect.poll(() => completed).toBe(1);
  expect(destination).toBe('account');
  expect(uploaded).toBe(1);
});
