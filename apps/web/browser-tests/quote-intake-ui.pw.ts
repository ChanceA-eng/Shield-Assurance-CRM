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
    if (url.pathname.endsWith('/quote-intake')) return route.fulfill({ json: url.searchParams.get('health') ? { available: true } : [{
      id: 'job-3', file_id: 'file-3', state: 'completed', file: { file_name: 'synthetic.txt' },
      result: [{ source_name: 'synthetic.txt', quote_id: null, warnings: ['Review needed.'],
        fields: {
          carrier: { state: 'found', values: [{ value: 'Example Mutual', page: 1 }] },
          line_of_business: { state: 'found', values: [{ value: 'Auto', page: 1 }] },
          premium: { state: 'found', values: [{ value: '100', page: 1 }] },
        }, pages: [{ page: 1, method: 'text', confidence: null, text: 'Synthetic source' }] }],
    }] });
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
  await page.getByText('synthetic.txt · Review needed').click();
  await page.getByRole('button', { name: 'Review and save extracted quote' }).click();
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
