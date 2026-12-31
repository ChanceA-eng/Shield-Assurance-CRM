import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { NextRequest, NextResponse } from 'next/server';
import { apiActorName, getApiSession } from '../../../../../lib/api-auth';
import { ACCOUNT_DOCUMENT_BUCKET, downloadStoredObject, isUuid, sanitizeDocumentName } from '../../../../../lib/account-documents';
import { renderUnderwritingSummary, type UnderwritingPacketSource } from '../../../../../lib/underwriting-packet';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { isRecord } from '../../../../../lib/workspace-validation';
import { hasTeamPermission } from '../../../../../lib/team-request-access';
import { mineFilter } from '../../../../../lib/record-owners';

interface Context { params: Promise<{ id: string }> }
interface LeadRow {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  source: string | null;
  line_of_business: string | null;
  primary_coverage: string | null;
  form_payload: unknown;
}
interface LeadDocument {
  id: string;
  file_name: string;
  content_type: string;
  file_size: number;
  storage_path: string;
}
interface LeadAsset { title: string | null; asset_type: string | null; metadata: Record<string, unknown> | null }

function nested(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}
function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }
function intakeFor(lead: LeadRow): Record<string, unknown> {
  const payload = nested(lead.form_payload);
  return nested(nested(payload.agent_intake).answers);
}
function policyFromLead(lead: LeadRow): UnderwritingPacketSource['policies'][number] {
  const answers = intakeFor(lead);
  const current = nested(answers.current);
  const coverages = Array.isArray(answers.coverages) ? answers.coverages.map(text).filter(Boolean) : [];
  const requested = lead.primary_coverage || coverages[0] || lead.line_of_business || 'Requested coverage';
  return {
    carrier: text(current.carrier) || null,
    line: requested,
    policyNumber: text(current.policy_number) || null,
    status: 'Prospect submission',
    effective: text(current.effective) || null,
    expiration: text(current.expiration) || null,
    premium: text(current.premium) ? Number(text(current.premium)) || null : null,
    coverage: {
      ...nested(answers.personal_quote_details),
      ...nested(answers.commercial_quote_details),
      ...(text(current.coverage_limits) ? { coverage_limits: text(current.coverage_limits) } : {}),
      ...(text(current.deductibles) ? { deductibles: text(current.deductibles) } : {}),
      ...(coverages.length ? { requested_coverages: coverages } : {}),
    },
  };
}
function missingLeadItems(lead: LeadRow, assets: LeadAsset[], documents: LeadDocument[]): string[] {
  const answers = intakeFor(lead);
  const kind = text(answers.kind) || text(lead.line_of_business).toLowerCase();
  const current = nested(answers.current);
  const requested = String(lead.primary_coverage || (Array.isArray(answers.coverages) ? answers.coverages.join(', ') : '') || '');
  const missing: string[] = [];
  if (!lead.full_name.trim()) missing.push('Named insured');
  if (!['personal', 'commercial'].includes(kind)) missing.push('Prospect type (personal or commercial)');
  if (!lead.phone && !lead.email) missing.push('Phone or email');
  const address = lead.address?.trim() ?? '';
  if (!address || !/\b\d{5}(?:-\d{4})?\b/.test(address) || !/\b[A-Z]{2}\b/.test(address)
    || address.split(',').filter(Boolean).length < 3) missing.push('Complete address: street, city, state and ZIP');
  if (!requested) missing.push('Requested coverage / line of business');
  if (!text(current.carrier)) missing.push('Target carrier or MGA');
  if (!documents.length) missing.push('Supporting documents: declarations page / loss runs / schedules');
  else {
    const names = documents.map((file) => file.file_name.toLowerCase());
    if (!names.some((name) => /dec|declaration/.test(name))) missing.push('Declarations page or dec confirmation');
    if (kind === 'commercial' && !names.some((name) => /loss/.test(name))) missing.push('Loss runs');
  }
  const types = assets.map((asset) => String(asset.asset_type ?? '').toLowerCase());
  if (/auto/i.test(requested)) {
    if (!types.some((type) => /driver/.test(type))) missing.push('Driver schedule');
    if (!types.some((type) => /vehicle|auto|trailer/.test(type))) missing.push('Vehicle schedule');
  }
  if (/home|property|dwelling|renter|condo|landlord/i.test(requested)
    && !types.some((type) => /property|location|home/.test(type))) missing.push('Property / location schedule');
  return [...new Set(missing)];
}

async function packetContext(request: NextRequest, id: string): Promise<{
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>;
  lead: LeadRow;
  assets: LeadAsset[];
  documents: LeadDocument[];
  actor: string;
  actorId: string;
  canReadDocuments: boolean;
}> {
  const session = await getApiSession(request);
  if (session.error) throw new WorkspaceError('Sign in again.', session.error.status);
  if (!hasTeamPermission(session.teamAccess, 'leads.view', 'assigned')) throw new WorkspaceError('You do not have access to lead submissions.', 403);
  const db = getSupabaseServerClient();
  if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
  let leadQuery = db.from('leads')
    .select('id,full_name,phone,email,address,source,line_of_business,primary_coverage,form_payload').eq('id', id);
  if (!hasTeamPermission(session.teamAccess, 'leads.view')) leadQuery = leadQuery.or(mineFilter(session.user.id));
  const lead = await leadQuery.maybeSingle<LeadRow>();
  if (lead.error) throw databaseError(lead.error);
  if (!lead.data) throw new WorkspaceError('Lead not found.', 404);
  const canReadDocuments = hasTeamPermission(session.teamAccess, 'documents.view', 'assigned');
  const [assets, documents] = await Promise.all([
    db.from('client_assets').select('title,asset_type,metadata').eq('lead_id', id).is('archived_at', null).order('updated_at', { ascending: false }).limit(100),
    canReadDocuments
      ? db.from('lead_documents').select('id,file_name,content_type,file_size,storage_path')
        .eq('lead_id', id).order('uploaded_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (assets.error) throw databaseError(assets.error);
  if (documents.error) throw databaseError(documents.error);
  return {
    db, lead: lead.data, assets: assets.data ?? [], documents: documents.data ?? [],
    actor: apiActorName(session.user), actorId: session.user.id, canReadDocuments,
  };
}

function sourceFor(context: Awaited<ReturnType<typeof packetContext>>, documents: LeadDocument[], generatedAt: string): UnderwritingPacketSource {
  const answers = intakeFor(context.lead);
  const kind = text(answers.kind) || (text(context.lead.line_of_business).toLowerCase() === 'commercial' ? 'commercial' : 'personal');
  const policy = policyFromLead(context.lead);
  return {
    generatedAt, generatedBy: context.actor,
    account: {
      name: context.lead.full_name,
      type: kind,
      phone: context.lead.phone,
      email: context.lead.email,
      address: context.lead.address,
      source: context.lead.source,
      intakeDetails: answers.additional_details ?? null,
    },
    policies: [policy],
    assets: context.assets.map((asset) => ({
      title: asset.title || 'Schedule item',
      type: asset.asset_type || 'asset',
      details: asset.metadata?.details ?? asset.metadata ?? null,
    })),
    documents: documents.map((file) => ({ name: file.file_name, size: file.file_size })),
    missing: missingLeadItems(context.lead, context.assets, documents),
  };
}

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    if (!isUuid(id)) throw new WorkspaceError('Choose a valid lead.', 400);
    const packet = await packetContext(request, id);
    const policy = policyFromLead(packet.lead);
    const lastExport = await packet.db.from('lead_underwriting_packet_exports')
      .select('generated_by_name,file_count,created_at').eq('lead_id', id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (lastExport.error) throw databaseError(lastExport.error);
    return NextResponse.json({
      missing: missingLeadItems(packet.lead, packet.assets, packet.documents),
      carrier: policy.carrier,
      line_of_business: policy.line,
      documents: packet.documents.map((file) => ({ id: file.id, file_name: file.file_name, file_size: file.file_size })),
      last_export: lastExport.data,
      can_read_documents: packet.canReadDocuments,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'lead-underwriting-packet'); }
}

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    if (!isUuid(id)) throw new WorkspaceError('Choose a valid lead.', 400);
    const packet = await packetContext(request, id);
    const body = await workspaceBody(request);
    const requested = body.file_ids;
    if (requested !== undefined && (!Array.isArray(requested) || requested.length > 30 || requested.some((fileId) => !isUuid(fileId)))) {
      throw new WorkspaceError('Choose up to 30 valid supporting documents.', 400);
    }
    if (Array.isArray(requested) && requested.length && !packet.canReadDocuments) {
      throw new WorkspaceError('You do not have access to attach lead documents to this packet.', 403);
    }
    const ids = requested === undefined ? new Set(packet.documents.map((file) => file.id)) : new Set(requested);
    const included = packet.documents.filter((file) => ids.has(file.id));
    const size = included.reduce((total, file) => total + file.file_size, 0);
    if (size > 40 * 1024 * 1024) throw new WorkspaceError('The selected supporting files exceed 40 MB. Select fewer files.', 413);
    const generatedAt = new Date().toISOString();
    const source = sourceFor(packet, included, generatedAt);
    const summary = await renderUnderwritingSummary(source);
    const summaryHash = createHash('sha256').update(summary).digest('hex');
    const audit = await packet.db.from('lead_underwriting_packet_exports').insert({
      lead_id: id, generated_by: packet.actorId, generated_by_name: packet.actor,
      carrier: source.policies[0]?.carrier ?? null, file_count: included.length,
      file_ids: included.map((file) => file.id), missing_items: source.missing, summary_sha256: summaryHash,
    });
    if (audit.error) throw databaseError(audit.error);
    const zip = new JSZip();
    zip.file('00-Underwriting-Submission-Summary.pdf', summary);
    zip.file('MANIFEST.txt', [
      'Shield Assurance Lead Underwriting Packet',
      `Prospect: ${source.account.name}`, `Generated: ${generatedAt}`, `Prepared by: ${source.generatedBy}`,
      '', 'This packet is an agency submission worksheet, not an ACORD or binding application.', '',
      'Supporting documents:', ...(included.length ? included.map((file) => `- ${file.file_name}`) : ['- None selected']),
      '', `Summary SHA-256: ${summaryHash}`,
    ].join('\n'));
    for (const [index, file] of included.entries()) {
      const stored = await downloadStoredObject(packet.db, { bucket: ACCOUNT_DOCUMENT_BUCKET, path: file.storage_path });
      if (!stored.ok) throw new WorkspaceError(`Could not include ${file.file_name}: ${stored.message}`, stored.status);
      zip.file(`Supporting-Documents/${String(index + 1).padStart(2, '0')}-${sanitizeDocumentName(file.file_name)}`, await stored.blob.arrayBuffer());
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${sanitizeDocumentName(`${source.account.name}-lead-underwriting-packet.zip`)}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) { return workspaceApiError(error, 'lead-underwriting-packet'); }
}
