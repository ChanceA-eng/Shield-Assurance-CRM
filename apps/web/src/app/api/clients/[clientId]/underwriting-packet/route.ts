import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { NextRequest, NextResponse } from 'next/server';
import { apiActorName, getApiSession } from '../../../../../lib/api-auth';
import {
  CLIENT_FILE_COLUMNS, downloadStoredObject, isUuid, sanitizeDocumentName, storedLocation, type ClientFileRecord,
} from '../../../../../lib/account-documents';
import { mineFilter } from '../../../../../lib/record-owners';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { accountDocumentReadScope, accountRecordScope } from '../../../../../lib/team-request-access';
import { renderUnderwritingSummary, type UnderwritingPacketSource } from '../../../../../lib/underwriting-packet';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../../lib/record-scope';

interface Context { params: Promise<{ clientId: string }> }
interface ClientRow {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  source: string | null;
  account_type: string | null;
  intake_details: unknown;
}
interface PolicyRow {
  id: string;
  carrier: string | null;
  line_of_business: string | null;
  policy_number: string | null;
  status: string | null;
  effective_date: string | null;
  renewal_date: string | null;
  expiration_date: string | null;
  premium: number | string | null;
  quote_snapshot: unknown;
}
interface AssetRow { title: string | null; asset_type: string | null; metadata: Record<string, unknown> | null }

async function packetContext(request: NextRequest, clientId: string): Promise<{
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>;
  client: ClientRow;
  policies: PolicyRow[];
  assets: AssetRow[];
  files: ClientFileRecord[];
  actor: string;
  actorId: string;
}> {
  const session = await getApiSession(request);
  if (session.error) throw new WorkspaceError(session.error.status === 401 ? 'Sign in again.' : 'You do not have access to this account.', session.error.status);
  const db = getSupabaseServerClient();
  if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
  const accountScope = accountRecordScope(session.teamAccess, 'accounts.view');
  if (!accountScope) throw new WorkspaceError('You do not have access to account records.', 403);
  let clientQuery = db.from('clients')
    .select('id,full_name,phone,email,address,source,account_type,intake_details')
    .eq('id', clientId);
  if (accountScope === 'assigned') clientQuery = clientQuery.or(mineFilter(session.user.id));
  const client = await clientQuery.maybeSingle<ClientRow>();
  if (client.error) throw databaseError(client.error);
  if (!client.data) throw new WorkspaceError('Account not found or unavailable.', 404);

  const [policies, assets, files] = await Promise.all([
    db.from('policies').select('id,carrier,line_of_business,policy_number,status,effective_date,renewal_date,expiration_date,premium,quote_snapshot')
      .eq('client_id', clientId).order('expiration_date', { ascending: false }).limit(30),
    db.from('client_assets').select('title,asset_type,metadata').eq('client_id', clientId).is('archived_at', null)
      .order('updated_at', { ascending: false }).limit(100),
    accountDocumentReadScope(session.teamAccess)
      ? db.from('client_files').select(CLIENT_FILE_COLUMNS).eq('client_id', clientId).eq('status', 'stored')
        .order('uploaded_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (policies.error) throw databaseError(policies.error);
  if (assets.error) throw databaseError(assets.error);
  if (files.error) throw databaseError(files.error);
  return {
    db, client: client.data, policies: policies.data ?? [], assets: assets.data ?? [],
    files: (files.data ?? []).filter((file): file is ClientFileRecord => Boolean(storedLocation(file))),
    actor: apiActorName(session.user), actorId: session.user.id,
  };
}

function missingItems(client: ClientRow, policies: PolicyRow[], assets: AssetRow[], files: ClientFileRecord[]): string[] {
  const missing: string[] = [];
  if (!client.full_name.trim()) missing.push('Named insured');
  if (!client.account_type || client.account_type === 'unknown') missing.push('Account type (personal or commercial)');
  if (!client.phone && !client.email) missing.push('Phone or email');
  const address = client.address?.trim() ?? '';
  if (!address || !/\b\d{5}(?:-\d{4})?\b/.test(address) || !/\b[A-Z]{2}\b/.test(address) || address.split(',').filter(Boolean).length < 3) {
    missing.push('Complete address: street, city, state and ZIP');
  }
  if (!policies.length) missing.push('Requested coverage, limits and effective date');
  const assetTypes = new Set(assets.map((asset) => asset.asset_type?.toLowerCase() ?? ''));
  const lines = policies.map((policy) => String(policy.line_of_business ?? '').toLowerCase());
  for (const policy of policies.slice(0, 5)) {
    if (!policy.carrier) missing.push(`Carrier for ${policy.line_of_business ?? 'policy'}`);
    if (!policy.line_of_business) missing.push('Line of business');
    if (!policy.effective_date || !policy.renewal_date && !policy.expiration_date) missing.push('Policy term dates');
  }
  if (lines.some((line) => /auto/.test(line))) {
    if (![...assetTypes].some((type) => /driver/.test(type))) missing.push('Driver schedule');
    if (![...assetTypes].some((type) => /vehicle|auto|trailer/.test(type))) missing.push('Vehicle schedule');
  }
  if (lines.some((line) => /home|dwelling|property|renter|condo|landlord/.test(line))
    && ![...assetTypes].some((type) => /property|location|home/.test(type))) missing.push('Property / location schedule');
  const names = files.map((file) => file.file_name.toLowerCase());
  if (!files.length) missing.push('Supporting documents: declarations page / loss runs / schedules');
  else {
    if (!names.some((name) => /dec|declaration/.test(name))) missing.push('Declarations page or dec confirmation');
    if (lines.some((line) => /commercial|business|workers|umbrella|liability/.test(line))
      && !names.some((name) => /loss/.test(name))) missing.push('Loss runs');
  }
  return [...new Set(missing)];
}

function sourceFor(
  context: Awaited<ReturnType<typeof packetContext>>,
  included: ClientFileRecord[],
  generatedAt: string,
): UnderwritingPacketSource {
  const missing = missingItems(context.client, context.policies, context.assets, included);
  return {
    generatedAt,
    generatedBy: context.actor,
    account: {
      name: context.client.full_name,
      type: context.client.account_type,
      phone: context.client.phone,
      email: context.client.email,
      address: context.client.address,
      source: context.client.source,
      intakeDetails: context.client.intake_details,
    },
    policies: context.policies.map((policy) => ({
      carrier: policy.carrier,
      line: policy.line_of_business,
      policyNumber: policy.policy_number,
      status: policy.status,
      effective: policy.effective_date,
      expiration: policy.renewal_date ?? policy.expiration_date,
      premium: policy.premium === null ? null : Number(policy.premium),
      coverage: policy.quote_snapshot ?? null,
    })),
    assets: context.assets.map((asset) => ({
      title: asset.title || 'Schedule item',
      type: asset.asset_type || 'asset',
      details: asset.metadata?.details ?? asset.metadata ?? null,
    })),
    documents: included.map((file) => ({ name: file.file_name, size: file.file_size })),
    missing,
  };
}

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { clientId } = await context.params;
    if (!isUuid(clientId)) throw new WorkspaceError('Choose a valid account.', 400);
    const packet = await packetContext(request, clientId);
    const latest = packet.policies[0];
    const lastExport = await packet.db.from('underwriting_packet_exports')
      .select('generated_by_name,file_count,created_at')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastExport.error) throw databaseError(lastExport.error);
    return NextResponse.json({
      missing: missingItems(packet.client, packet.policies, packet.assets, packet.files),
      carrier: latest?.carrier ?? null,
      line_of_business: latest?.line_of_business ?? null,
      documents: packet.files.map((file) => ({ id: file.id, file_name: file.file_name, file_size: file.file_size })),
      last_export: lastExport.data,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'underwriting-packet'); }
}

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { clientId } = await context.params;
    if (!isUuid(clientId)) throw new WorkspaceError('Choose a valid account.', 400);
    const body = await workspaceBody(request);
    const packet = await packetContext(request, clientId);
    const requested = body.file_ids;
    if (requested !== undefined && (!Array.isArray(requested) || requested.length > 30 || requested.some((id) => !isUuid(id)))) {
      throw new WorkspaceError('Choose up to 30 valid supporting documents.', 400);
    }
    const ids = requested === undefined ? new Set(packet.files.map((file) => file.id)) : new Set(requested);
    const included = packet.files.filter((file) => ids.has(file.id));
    const size = included.reduce((total, file) => total + (file.file_size ?? 0), 0);
    if (size > 40 * 1024 * 1024) throw new WorkspaceError('The selected supporting files exceed 40 MB. Select fewer files.', 413);

    const generatedAt = new Date().toISOString();
    const source = sourceFor(packet, included, generatedAt);
    const summary = await renderUnderwritingSummary(source);
    const summaryHash = createHash('sha256').update(summary).digest('hex');
    const audit = await packet.db.from('underwriting_packet_exports').insert({
      client_id: clientId,
      generated_by: packet.actorId,
      generated_by_name: packet.actor,
      carrier: source.policies[0]?.carrier ?? null,
      file_count: included.length,
      file_ids: included.map((file) => file.id),
      missing_items: source.missing,
      summary_sha256: summaryHash,
    });
    if (audit.error) throw databaseError(audit.error);

    const zip = new JSZip();
    zip.file('00-Underwriting-Submission-Summary.pdf', summary);
    zip.file('MANIFEST.txt', [
      'Shield Assurance Underwriting Packet',
      `Account: ${source.account.name}`,
      `Generated: ${generatedAt}`,
      `Prepared by: ${source.generatedBy}`,
      '',
      'This packet includes a CRM-generated submission summary, not an ACORD or binding application.',
      '',
      'Supporting documents:',
      ...(included.length ? included.map((file) => `- ${file.file_name}`) : ['- None selected']),
      '',
      `Summary SHA-256: ${summaryHash}`,
    ].join('\n'));
    for (const [index, file] of included.entries()) {
      const location = storedLocation(file);
      if (!location) continue;
      const stored = await downloadStoredObject(packet.db, location);
      if (!stored.ok) throw new WorkspaceError(`Could not include ${file.file_name}: ${stored.message}`, stored.status);
      zip.file(`Supporting-Documents/${String(index + 1).padStart(2, '0')}-${sanitizeDocumentName(file.file_name)}`, await stored.blob.arrayBuffer());
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const safeName = sanitizeDocumentName(`${source.account.name}-underwriting-packet.zip`);
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) { return workspaceApiError(error, 'underwriting-packet'); }
}

