import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { ACCOUNT_DOCUMENT_BUCKET, storedLocation, type ClientFileRecord } from '../src/lib/account-documents';
import { QuoteReadError, readQuoteSources, type QuoteReadErrorCode } from '../src/lib/quote-file-extraction';
import { applyLocalQuoteExtraction, mergeLocalInsuranceFields, reconcileQuoteAccount } from '../src/lib/quote-intake-result';
import { extractQuoteFieldsLocally, QuoteLocalAiError } from '../src/lib/quote-local-ai';

const run = promisify(execFile);
const requireHere = createRequire(__filename);
const { signatureVersion } = requireHere('./scan-prospect-documents.cjs') as { signatureVersion: (version: string) => string };

async function main(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const scanner = process.env.PROSPECT_CLAMSCAN_PATH;
  if (!url || !key || !scanner) throw new Error('Private quote worker configuration is incomplete.');
  const database = process.env.PROSPECT_CLAMAV_DATABASE ? [`--database=${process.env.PROSPECT_CLAMAV_DATABASE}`] : [];
  const db = createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(30000) }) },
  });
  signatureVersion((await run(scanner, [...database, '--version'], { timeout: 30000 })).stdout);
  const heartbeat = await db.from('quote_intake_worker_status').upsert({ id: true, seen_at: new Date().toISOString() });
  if (heartbeat.error) throw new Error('Quote worker status is unavailable.');
  const heartbeatTimer = setInterval(() => {
    void db.from('quote_intake_worker_status').upsert({ id: true, seen_at: new Date().toISOString() })
      .then(({ error }) => { if (error) console.error('[quote-worker] Worker heartbeat could not be recorded.'); });
  }, 60000);
  heartbeatTimer.unref();
  const claim = await db.rpc('claim_quote_intake');
  if (claim.error) throw new Error('Quote queue is unavailable. Check the migration and worker configuration.');
  const job = claim.data as { id: string; client_id: string; file_id: string; lease_id: string; purpose?: 'quote' | 'policy' } | null;
  if (!job) return;
  let leaseLost = false;
  let leaseRenewal: Promise<void> | null = null;
  const renewLease = async (): Promise<void> => {
    if (leaseLost) throw new Error('Quote processing lease was lost.');
    if (!leaseRenewal) {
      leaseRenewal = (async () => {
        const renewed = await db.rpc('renew_quote_intake', { p_id: job.id, p_lease: job.lease_id });
        if (renewed.error || renewed.data !== true) {
          leaseLost = true;
          throw new Error('Quote processing lease could not be renewed.');
        }
      })();
    }
    try { await leaseRenewal; } finally { leaseRenewal = null; }
  };
  const leaseTimer = setInterval(() => {
    void renewLease().catch(() => console.error('[quote-worker] Processing lease renewal failed.'));
  }, 5 * 60 * 1000);
  leaseTimer.unref();
  let directory: string | null = null;
  let failure: QuoteReadErrorCode | null = null;
  let result: Awaited<ReturnType<typeof readQuoteSources>> | null = null;
  try {
    await renewLease();
    const file = await db.from('client_files')
      .select('id,client_id,file_name,file_url,file_type,file_size,status,metadata,uploaded_at,created_at')
      .eq('id', job.file_id).eq('client_id', job.client_id).maybeSingle<ClientFileRecord>();
    if (file.error) throw new QuoteReadError('storage_unavailable');
    const location = file.data ? storedLocation(file.data) : null;
    if (!file.data || file.data.status !== 'stored' || !location || location.bucket !== ACCOUNT_DOCUMENT_BUCKET) throw new QuoteReadError('storage_unavailable');
    const download = await db.storage.from(location.bucket).download(location.path);
    if (download.error || !download.data) throw new QuoteReadError('storage_unavailable');
    const bytes = Buffer.from(await download.data.arrayBuffer());
    if (bytes.length !== location.size || bytes.length > 25 * 1024 * 1024) throw new QuoteReadError('too_large');
    directory = await mkdtemp(path.join(tmpdir(), 'crm-quote-scan-'));
    const target = path.join(directory, 'document');
    await writeFile(target, bytes, { mode: 0o600 });
    try {
      await run(scanner, [...database, '--no-summary', '--max-filesize=26M', '--max-scansize=60M',
        '--max-recursion=4', '--alert-exceeds-max=yes', '--alert-encrypted=yes', '--', target],
      { timeout: 120000, maxBuffer: 128 * 1024 });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 1) throw new QuoteReadError('unsafe');
      throw new QuoteReadError('processing_failed');
    }
    result = await readQuoteSources(file.data.file_name, bytes);
    for (const source of result) {
      const ai = await extractQuoteFieldsLocally(source.pages, async (input, init) => {
        await renewLease();
        return fetch(input, init);
      }, job.purpose ?? 'quote');
      if (job.purpose === 'policy') {
        source.fields = mergeLocalInsuranceFields(source.fields, ai);
        source.extraction_method = 'local_ai'; source.quote = null; source.quote_id = null;
        source.warnings = source.warnings.filter((warning) => !warning.includes('quote'));
      } else applyLocalQuoteExtraction(source, ai);
    }
    const account = await db.from('clients').select('full_name').eq('id', job.client_id).maybeSingle<{ full_name: string | null }>();
    if (account.error || !account.data) throw new QuoteReadError('storage_unavailable');
    for (const source of result) reconcileQuoteAccount(source, account.data.full_name ?? '');
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 3400000) throw new QuoteReadError('too_large');
  } catch (error) {
    failure = error instanceof QuoteReadError || error instanceof QuoteLocalAiError ? error.code : 'processing_failed';
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
  clearInterval(leaseTimer);
  if (leaseRenewal) {
    try { await leaseRenewal; }
    catch { console.error('[quote-worker] Final lease renewal failed; the database will validate ownership.'); }
  }
  const finished = await db.rpc('finish_quote_intake', {
    p_id: job.id, p_lease: job.lease_id, p_result: result, p_error: failure,
  });
  if (finished.error) throw new Error('Quote processing result could not be saved; the lease will be retried.');
}

void main().catch(() => {
  console.error('[quote-worker] Processing could not complete. Check worker status, database access and scanner configuration.');
  process.exitCode = 1;
});
