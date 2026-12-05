import { test, expect } from '@playwright/test';

test('uploads once, retries queueing, and shows private worker status', async ({ page }) => {
  let uploaded = 0, queued = false, queueAttempts = 0;
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith('/quote-intake') && method === 'GET') {
      return route.fulfill({ json: url.searchParams.get('health') ? { available: false } : queued ? [{
        id: 'job-1', file_id: 'file-1', state: 'queued', file: { file_name: 'synthetic.txt' }, result: null,
      }] : [] });
    }
    if (url.pathname.endsWith('/files/upload')) return route.fulfill({ json: {
      upload: { signed_url: `${url.origin}/signed-upload`, storage_path: 'synthetic', content_type: 'text/plain', token: 'test' },
      file: { file_name: 'synthetic.txt', content_type: 'text/plain', file_size: 15 },
    } });
    if (url.pathname.endsWith('/files/upload/complete')) return route.fulfill({ json: { id: 'file-1' } });
    if (url.pathname.endsWith('/quote-intake') && method === 'POST') {
      queueAttempts += 1;
      if (queueAttempts === 1) return route.fulfill({ status: 503, json: { message: 'Queue unavailable.' } });
      queued = true; return route.fulfill({ json: { id: 'job-1' } });
    }
    return route.fulfill({ status: 404, json: { message: 'Unexpected test request.' } });
  });
  await page.route('**/signed-upload', async (route) => { uploaded += 1; await route.fulfill({ status: 200, body: '' }); });
  await page.goto('/browser-tests/quote-intake-harness.html');
  await expect(page.getByRole('status').filter({ hasText: 'offline' })).toBeVisible();
  await page.getByLabel('Quote document', { exact: true }).setInputFiles({ name: 'synthetic.txt', mimeType: 'text/plain', buffer: Buffer.from('INSURANCE QUOTE') });
  await page.getByRole('button', { name: 'Upload and read quote' }).click();
  await expect(page.getByRole('alert')).toContainText('The original is stored');
  await page.getByRole('button', { name: 'Upload and read quote' }).click();
  await expect(page.getByText('Processing continues on the private worker.')).toBeVisible();
  expect(uploaded).toBe(1);
  expect(queueAttempts).toBe(2);
});

test('shows extracted values, conflicts and source text without inventing a draft', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('health')) return route.fulfill({ json: { available: true } });
    return route.fulfill({ json: [{
      id: 'job-2', file_id: 'file-2', state: 'completed', file: { file_name: 'synthetic.txt' },
      result: [{ source_name: 'synthetic.txt', quote_id: null, warnings: ['Some extracted values conflict.'],
        fields: {
          carrier: { state: 'found', values: [{ value: 'Example Mutual', page: 1, excerpt: 'Carrier: Example Mutual' }] },
          premium: { state: 'conflict', values: [{ value: '100', page: 1 }, { value: '200', page: 1 }] },
        }, pages: [{ page: 1, method: 'text', confidence: null, text: 'Synthetic source evidence' }] }],
    }] });
  });
  await page.goto('/browser-tests/quote-intake-harness.html');
  await page.getByText('synthetic.txt · Review needed').click();
  await expect(page.getByText('Quoted premium — conflicting values')).toBeVisible();
  await page.getByText('Source page 1').click();
  await expect(page.getByText('Synthetic source evidence')).toBeVisible();
  await page.getByRole('button', { name: 'Review and save extracted quote' }).click();
  await expect(page.getByLabel('Selected carrier')).toHaveText('Example Mutual');
});

test('recovers a saved quote when attaching its original fails, even after editing', async ({ page }) => {
  let attachAttempts = 0;
  const saves: Array<{ method: string; premium: string; id: string }> = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith('/quote-intake')) {
      if (method === 'PATCH') return route.fulfill({ json: { reviewed: true } });
      return route.fulfill({ json: url.searchParams.get('health') ? { available: true } : [{
      id: 'job-3', file_id: 'file-3', state: 'completed', file: { file_name: 'synthetic.txt' },
      result: [{ source_name: 'synthetic.txt', quote_id: null, warnings: ['Review needed.'],
        fields: {
          carrier: { state: 'found', values: [{ value: 'Example Mutual', page: 1 }] },
          line_of_business: { state: 'found', values: [{ value: 'Auto', page: 1 }] },
          premium: { state: 'found', values: [{ value: '100', page: 1 }] },
        }, pages: [{ page: 1, method: 'text', confidence: null, text: 'Synthetic source' }] }],
      }] });
    }
    if (url.pathname === '/api/quote-options') {
      if (method === 'GET') return route.fulfill({ json: [] });
      const body = route.request().postDataJSON();
      saves.push({ method, premium: body.premium, id: body.id });
      return route.fulfill({ json: { ...body, client_id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5', updated_at: '2027-01-01T00:00:00Z' } });
    }
    if (url.pathname === '/api/placement-documents') {
      attachAttempts += 1;
      return route.fulfill(attachAttempts === 1 ? { status: 503, json: { message: 'Attachment unavailable.' } } : { json: {} });
    }
    return route.fulfill({ status: 404, json: { message: 'Unexpected test request.' } });
  });
  await page.goto('/browser-tests/quote-intake-harness.html?panel');
  await page.getByRole('button', { name: 'Add quote' }).click();
  await page.getByRole('button', { name: 'Upload a quote' }).click();
  await page.getByText('synthetic.txt · Review needed').click();
  await page.getByRole('button', { name: 'Review and save extracted quote' }).click();
  await page.getByLabel('I checked this quote against the original document.').check();
  await page.getByRole('button', { name: 'Save quote option' }).click();
  await expect(page.getByRole('alert')).toContainText('quote was saved');
  await page.getByLabel('Premium').fill('150');
  await page.getByRole('button', { name: 'Save quote option' }).click();
  await expect(page.getByRole('form', { name: 'Quote option form' })).toHaveCount(0);
  expect(saves.map((save) => save.method)).toEqual(['POST', 'PATCH']);
  expect(saves[1].id).toBe(saves[0].id);
  expect(saves[1].premium).toBe('150');
  expect(attachAttempts).toBe(2);
});

test('keeps intake out of the quote page and offers coverage-specific manual fields', async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  const records: Array<Record<string, unknown>> = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/quote-options') {
      if (route.request().method() === 'GET') return route.fulfill({ json: records });
      const body = route.request().postDataJSON() as Record<string, unknown>;
      saves.push(body);
      const saved = { ...body, client_id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5', updated_at: '2027-01-01T00:00:00Z' };
      const index = records.findIndex((record) => record.id === body.id);
      if (index < 0) records.push(saved); else records[index] = saved;
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ status: 404, json: { message: 'Unexpected test request.' } });
  });

  await page.goto('/browser-tests/quote-intake-harness.html?panel');
  await expect(page.getByRole('region', { name: 'Quote document intake' })).toHaveCount(0);
  for (const [kind, field, value] of [
    ['Auto', 'Vehicles', '2020 Example Sedan'],
    ['Home', 'Property', 'Synthetic dwelling'],
    ['Commercial', 'Business', 'Synthetic bakery'],
  ] as const) {
    await page.getByRole('button', { name: 'Add quote' }).click();
    await page.getByRole('button', { name: kind, exact: true }).click();
    await expect(page.getByLabel('Line of business')).toHaveValue(kind);
    await page.getByLabel('Carrier').fill('Example Mutual');
    await page.getByLabel('Premium').fill('100');
    await page.getByLabel(field, { exact: true }).fill(value);
    await page.getByRole('button', { name: 'Save quote option' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(saves.at(-1)).toMatchObject({ line_of_business: kind, details: { [field]: value } });
  }
  await expect(page.getByRole('button', { name: 'Edit quote from Example Mutual' })).toHaveCount(3);
  await page.getByRole('button', { name: 'Edit quote from Example Mutual' }).last().click();
  await expect(page.getByRole('textbox', { name: 'Business', exact: true })).toHaveValue('Synthetic bakery');
  await page.getByRole('textbox', { name: 'Business', exact: true }).fill('Synthetic workshop');
  await page.getByRole('button', { name: 'Save quote option' }).click();
  expect(saves.at(-1)).toMatchObject({ details: { Business: 'Synthetic workshop' } });
});

test('shows reviewed policy coverage without showing source controls', async ({ page }) => {
  await page.route('**/api/placement-documents?**', async (route) => route.fulfill({ json: [{
    file_snapshot: { metadata: { intake_review: { coverage_limits: 'Synthetic liability: $100,000', deductibles: '$500' } } },
  }] }));
  await page.goto('/browser-tests/quote-intake-harness.html?policy');
  await expect(page.getByRole('region', { name: 'Reviewed coverage details' })).toContainText('Synthetic liability: $100,000');
  await expect(page.getByText('Carrier confirmation evidence')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /policy documents/i })).toHaveCount(0);
});

test('shows policy-specific reviewed details instead of mutable document metadata', async ({ page }) => {
  let linkRequests = 0;
  await page.route('**/api/placement-documents?**', async (route) => {
    linkRequests++;
    return route.fulfill({ json: [{ file_snapshot: { metadata: { intake_review: { coverage_limits: 'Changed later' } } } }] });
  });
  await page.goto('/browser-tests/quote-intake-harness.html?policy-details');
  await expect(page.getByRole('region', { name: 'Reviewed coverage details' })).toContainText('Original term: $100,000');
  await expect(page.getByText('Changed later')).toHaveCount(0);
  expect(linkRequests).toBe(0);
});

test('reviews an automatically saved quote without creating a duplicate', async ({ page }) => {
  const methods: string[] = [];
  const saved = { id: 'existing', client_id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5',
    carrier: 'Example Mutual', line_of_business: 'Auto', premium: 150, effective_date: null,
    expiration_date: null, limits: '', deductibles: '', notes: 'Agent edits', status: 'draft',
    updated_at: '2027-01-01T00:00:00Z' };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/quote-intake')) {
      if (route.request().method() === 'PATCH') return route.fulfill({ json: { reviewed: true } });
      return route.fulfill({ json: url.searchParams.get('health') ? { available: true } : [{
      id: 'job', file_id: 'file', state: 'completed', file: { file_name: 'synthetic.txt' },
      result: [{ source_name: 'synthetic.txt', quote_id: 'existing', warnings: [], fields: {},
        pages: [{ page: 1, method: 'text', confidence: null, text: 'Synthetic source' }] }],
      }] });
    }
    if (url.pathname === '/api/quote-options') {
      if (route.request().method() === 'GET') return route.fulfill({ json: [saved] });
      methods.push(route.request().method());
      expect(route.request().postDataJSON()).toMatchObject({ id: 'existing', notes: 'Agent edits' });
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ status: 404, json: { message: 'Unexpected test request.' } });
  });
  await page.goto('/browser-tests/quote-intake-harness.html?panel');
  await page.getByRole('button', { name: 'Add quote' }).click();
  await page.getByRole('button', { name: 'Upload a quote' }).click();
  await page.getByText('synthetic.txt · Draft quote saved').click();
  await page.getByRole('button', { name: 'Review saved draft' }).click();
  await expect(page.getByLabel('Notes')).toHaveValue('Agent edits');
  await page.getByLabel('I checked this quote against the original document.').check();
  await page.getByRole('button', { name: 'Save quote option' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(methods).toEqual(['PATCH']);
});

test('records coverage-specific manual policy details in the popup', async ({ page }) => {
  const account = 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5';
  const saves: Array<Record<string, unknown>> = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/clients') return route.fulfill({ json: [{ id: account, full_name: 'Synthetic account' }] });
    if (url.pathname === '/api/policies' && route.request().method() === 'POST') {
      saves.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ json: { id: 'synthetic-policy', warnings: [] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/browser-tests/quote-intake-harness.html?policy-page');
  await page.getByRole('button', { name: '+ New Policy' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Policy' });
  await dialog.getByLabel('Account', { exact: true }).selectOption(account);
  await dialog.getByRole('button', { name: 'Enter manually' }).click();
  await dialog.getByLabel('Line of business').selectOption('Auto');
  await expect(dialog.getByLabel('Vehicles', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Drivers', { exact: true })).toBeVisible();
  await dialog.getByLabel('Line of business').selectOption('Home');
  await expect(dialog.getByLabel('Properties / locations')).toHaveAttribute('placeholder', /dwelling/i);
  await expect(dialog.getByLabel('Drivers', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Line of business').selectOption('Commercial');
  await expect(dialog.getByLabel('Coverage limits')).toHaveAttribute('placeholder', /business income/i);
  await dialog.getByLabel('Coverage limits').fill('General aggregate: $2,000,000');
  await dialog.getByLabel('Properties / locations').fill('Synthetic shop');
  await dialog.getByPlaceholder('Carrier', { exact: true }).fill('Example Mutual');
  await dialog.getByPlaceholder('Premium', { exact: true }).fill('1200');
  await dialog.getByPlaceholder('Policy Number').fill('SYN-1234');
  await dialog.getByLabel('Effective date').fill('2026-01-01');
  await dialog.getByLabel('Expiration date').fill('2027-01-01');
  await dialog.getByLabel('Evidence date').fill('2026-01-01');
  await dialog.getByLabel('Carrier evidence reference').fill('Synthetic confirmation');
  await dialog.getByLabel('I reviewed this evidence and confirmed it applies to this exact policy term.').check();
  await dialog.getByLabel('Carrier binding or issuance confirmed.').check();
  await dialog.getByRole('button', { name: 'Save Policy' }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves[0]).toMatchObject({ line_of_business: 'Commercial', reviewed_details: {
    coverage_limits: 'General aggregate: $2,000,000', properties: 'Synthetic shop',
  } });
});

test('uploads and reviews a policy, then safely retries after linking fails', async ({ page }) => {
  const account = 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5';
  const fileId = 'c3db2f75-a682-4d14-8c76-693b4f123456';
  let queued = false, uploads = 0, attachments = 0, reviewed = 0;
  const saves: Array<Record<string, unknown>> = [];
  const found = (value: string) => ({ state: 'found', values: [{ value, page: 1, excerpt: value }] });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/clients') return route.fulfill({ json: [{ id: account, full_name: 'Synthetic account' }] });
    if (url.pathname.endsWith('/files/upload')) return route.fulfill({ json: {
      upload: { signed_url: `${url.origin}/signed-upload`, storage_path: 'synthetic', content_type: 'text/plain', token: 'test' },
      file: { file_name: 'synthetic.txt', content_type: 'text/plain', file_size: 15 },
    } });
    if (url.pathname.endsWith('/files/upload/complete')) return route.fulfill({ json: { id: fileId } });
    if (url.pathname.endsWith('/quote-intake')) {
      if (method === 'POST') { queued = true; return route.fulfill({ json: { id: 'synthetic-job' } }); }
      if (method === 'PATCH') { reviewed++; return route.fulfill({ json: { reviewed: true } }); }
      if (url.searchParams.has('health')) return route.fulfill({ json: { available: true } });
      return route.fulfill({ json: queued ? [{
        id: 'synthetic-job', file_id: fileId, state: 'completed', file: { file_name: 'synthetic.txt' },
        result: [{ source_name: 'synthetic.txt', quote_id: null, warnings: [], extraction_method: 'local_ai',
          fields: { carrier: found('Example Mutual'), line_of_business: found('Auto'), full_name: found('Synthetic account'),
            policy_number: found('SYN-1234'), premium: found('1200'), effective_date: found('2026-01-01'),
            expiration_date: found('2027-01-01'), coverage_limits: found('Liability: $100,000') },
          pages: [{ page: 1, method: 'text', confidence: null, text: 'Synthetic policy source' }] }],
      }] : [] });
    }
    if (url.pathname.endsWith('/files')) return route.fulfill({ json: [{
      id: fileId, file_name: 'synthetic.txt', source_kind: 'stored', status: 'stored',
    }] });
    if (url.pathname === '/api/placement-documents') {
      attachments++;
      return route.fulfill(attachments === 1 ? { status: 503, json: { message: 'Attachment unavailable.' } } : { json: {} });
    }
    if (url.pathname === '/api/policies' && method === 'POST') {
      saves.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ json: { id: 'synthetic-policy', warnings: [] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.route('**/signed-upload', async (route) => { uploads++; await route.fulfill({ status: 200, body: '' }); });
  await page.goto('/browser-tests/quote-intake-harness.html?policy-page');
  await page.getByRole('button', { name: '+ New Policy' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Policy' });
  await dialog.getByLabel('Account', { exact: true }).selectOption(account);
  await dialog.getByRole('button', { name: 'Upload a policy' }).click();
  await dialog.getByLabel('Policy document', { exact: true }).setInputFiles({ name: 'synthetic.txt', mimeType: 'text/plain', buffer: Buffer.from('INSURANCE POLICY') });
  await dialog.getByRole('button', { name: 'Upload and read policy' }).click();
  await dialog.getByText('synthetic.txt · Review needed').click();
  await dialog.getByRole('button', { name: 'Review and save extracted policy' }).click();
  await expect(dialog.getByLabel('Coverage limits')).toHaveValue('Liability: $100,000');
  await dialog.getByLabel('I checked these details against the original policy.').check();
  await dialog.getByLabel('Evidence date').fill('2026-01-01');
  await dialog.getByLabel('I reviewed this evidence and confirmed it applies to this exact policy term.').check();
  await dialog.getByLabel('Carrier binding or issuance confirmed.').check();
  await dialog.getByRole('button', { name: 'Save Policy' }).click();
  await expect(dialog.getByRole('alert')).toContainText('policy was saved');
  await dialog.getByRole('button', { name: 'Save Policy' }).click();
  await expect(dialog).toHaveCount(0);
  expect(uploads).toBe(1);
  expect(attachments).toBe(2);
  expect(reviewed).toBe(1);
  expect(saves).toHaveLength(2);
  expect(saves[1].request_id).toBe(saves[0].request_id);
  expect(saves[0].reviewed_details).toMatchObject({ coverage_limits: 'Liability: $100,000' });
});

test('changing accounts clears an extracted policy before manual entry', async ({ page }) => {
  const first = 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5';
  const second = 'c3db2f75-a682-4d14-8c76-693b4f123456';
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/clients') return route.fulfill({ json: [
      { id: first, full_name: 'Synthetic account one' }, { id: second, full_name: 'Synthetic account two' },
    ] });
    if (url.pathname.endsWith('/quote-intake')) return route.fulfill({ json: url.searchParams.has('health')
      ? { available: true } : [{
        id: 'job', file_id: 'file', state: 'completed', file: { file_name: 'synthetic.txt' },
        result: [{ source_name: 'synthetic.txt', quote_id: null, warnings: [], pages: [{ page: 1, method: 'text', text: 'Synthetic' }],
          fields: { carrier: { state: 'found', values: [{ value: 'Example Mutual', page: 1 }] },
            policy_number: { state: 'found', values: [{ value: 'SYN-1234', page: 1 }] } } }],
      }] });
    return route.fulfill({ json: [] });
  });
  await page.goto('/browser-tests/quote-intake-harness.html?policy-page');
  await page.getByRole('button', { name: '+ New Policy' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Policy' });
  await dialog.getByLabel('Account', { exact: true }).selectOption(first);
  await dialog.getByRole('button', { name: 'Upload a policy' }).click();
  await dialog.getByText('synthetic.txt · Review needed').click();
  await dialog.getByRole('button', { name: 'Review and save extracted policy' }).click();
  await expect(dialog.getByPlaceholder('Policy Number')).toHaveValue('SYN-1234');
  await dialog.getByLabel('Account', { exact: true }).selectOption(second);
  await dialog.getByRole('button', { name: 'Enter manually' }).click();
  await expect(dialog.getByPlaceholder('Policy Number')).toHaveValue('');
  await expect(dialog.getByPlaceholder('Carrier', { exact: true })).toHaveValue('');
  await expect(dialog.getByText('Source evidence')).toHaveCount(0);
});
