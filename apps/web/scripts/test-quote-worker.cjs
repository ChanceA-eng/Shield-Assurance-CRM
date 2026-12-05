const { spawn, spawnSync } = require('node:child_process');
const { createServer } = require('node:http');
const { mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..', '..', '..');
const clientId = 'cbd89cce-6741-43f9-a583-7dbe20eaa410';
const fileId = 'db369d63-ed58-4c0a-a62e-d2a7fce38e61';
const jobId = 'a22674de-4582-4758-b730-449707862a62';
const leaseId = '0133e568-ec61-4d85-a99b-e90b8e4caf06';
const text = [
  'INSURANCE QUOTE', 'Named Insured: Synthetic LLC', 'Carrier: Example Mutual',
  'Line of Business: Homeowners', 'Total Quote Premium: $1,200',
].join('\n');

async function runCase(scanner, directory, body, accountName, purpose = 'quote') {
  let finished;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let data = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { data += chunk; });
    request.on('end', () => {
      const json = (value) => { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
      if (url.pathname === '/api/chat') {
      JSON.parse(data);
        const candidate = (field, value, evidence) => ({ field, value, page: 1, evidence });
      json({ message: { content: JSON.stringify({ fields: Object.fromEntries([
          candidate('carrier', 'Example Mutual', 'Carrier: Example Mutual'),
          candidate('line_of_business', 'Homeowners', 'Line of Business: Homeowners'),
          candidate('full_name', 'Synthetic LLC', 'Named Insured: Synthetic LLC'),
          candidate('premium', '1200', 'Total Quote Premium: $1,200'),
          candidate('policy_number', 'SYN-1234', 'Policy Number: SYN-1234'),
      ].map(({ field, ...candidateValue }) => [field, candidateValue])) }) } });
        return;
      }
      if (url.pathname === '/rest/v1/quote_intake_worker_status') { response.writeHead(201); response.end(); return; }
      if (url.pathname === '/rest/v1/rpc/claim_quote_intake') { json({ id: jobId, client_id: clientId, file_id: fileId, lease_id: leaseId, purpose }); return; }
      if (url.pathname === '/rest/v1/rpc/renew_quote_intake') { json(true); return; }
      if (url.pathname === '/rest/v1/client_files') { json([{
        id: fileId, client_id: clientId, file_name: 'synthetic.txt', status: 'stored', file_size: body.length,
        metadata: { source_kind: 'stored', storage: { bucket: 'account-documents', path: 'clients/synthetic/document.txt',
          size: body.length, content_type: 'text/plain' } },
      }]); return; }
      if (url.pathname.startsWith('/storage/v1/object/')) { response.writeHead(200, { 'Content-Type': 'text/plain' }); response.end(body); return; }
      if (url.pathname === '/rest/v1/clients') { json([{ full_name: accountName }]); return; }
      if (url.pathname === '/rest/v1/rpc/finish_quote_intake') { finished = JSON.parse(data); json({ state: 'completed' }); return; }
      response.writeHead(404); response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const entry = path.join(__dirname, 'process-quote-documents.ts');
    const cli = require.resolve('tsx/cli');
    const child = spawn(process.execPath, [cli, entry], {
      cwd: root, windowsHide: true,
      env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${port}`,
        SUPABASE_SERVICE_ROLE_KEY: 'synthetic-test-key', ACCOUNT_DOCUMENTS_BUCKET: 'account-documents',
        CRM_QUOTE_AI_URL: `http://127.0.0.1:${port}/api/chat`,
        PROSPECT_CLAMSCAN_PATH: scanner, PROSPECT_CLAMAV_DATABASE: '', TEMP: directory, TMP: directory, TMPDIR: directory },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error('Synthetic worker timed out.')); }, 60000);
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('exit', (value) => { clearTimeout(timer); resolve(value); });
    });
    assert.equal(code, 0, 'Synthetic worker must complete successfully.');
    assert.ok(!output.includes('Synthetic LLC') && !output.includes('Example Mutual'), 'Worker output must not contain quote content.');
    assert.ok(finished, 'Worker must persist a result.');
    return finished;
  } finally { await new Promise((resolve) => server.close(resolve)); }
}

async function main() {
  if (process.platform !== 'win32') throw new Error('This test exercises the approved Windows worker and requires Windows.');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'crm-quote-worker-test-'));
  try {
    const scanner = path.join(directory, 'scanner.exe');
    const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const build = spawnSync(compiler, ['/nologo', `/out:${scanner}`, path.join(__dirname, 'test-fixtures', 'quote-scan-fixture.cs')],
      { encoding: 'utf8', windowsHide: true });
    if (build.status !== 0) throw new Error('The synthetic scanner fixture could not be built.');
    const success = await runCase(scanner, directory, Buffer.from(text), 'Synthetic LLC');
    assert.equal(success.p_error, null);
    assert.equal(success.p_result[0].quote.status, 'draft');
    assert.equal(success.p_result[0].quote.premium, 1200);
    assert.ok(success.p_result[0].quote_id);
    const mismatch = await runCase(scanner, directory, Buffer.from(text), 'Other LLC');
    assert.equal(mismatch.p_result[0].quote, null);
    assert.match(mismatch.p_result[0].warnings.join(' '), /matches this account/);
    const blocked = await runCase(scanner, directory, Buffer.from('SYNTHETIC_BLOCK'), 'Synthetic LLC');
    assert.equal(blocked.p_error, 'unsafe');
    assert.equal(blocked.p_result, null);
    const policy = await runCase(scanner, directory, Buffer.from(`${text}\nPolicy Number: SYN-1234`), 'Synthetic LLC', 'policy');
    assert.equal(policy.p_error, null);
    assert.equal(policy.p_result[0].quote, null);
    assert.equal(policy.p_result[0].quote_id, null);
    assert.equal(policy.p_result[0].fields.policy_number.values[0].value, 'SYN-1234');
    console.log('Private worker upload, scan, extraction, account matching and blocked-file behavior verified with synthetic data.');
  } finally { await rm(directory, { recursive: true, force: true }); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
