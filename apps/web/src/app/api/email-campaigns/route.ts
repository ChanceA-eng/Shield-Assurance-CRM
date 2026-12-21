import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { databaseError, workspaceApiError, workspaceBody } from '../../../lib/workspace-api';
import { requireTeamPermission } from '../../../lib/team-request-access';
import { parseEmailCampaignInput, readEmailCampaignDraft } from '../../../lib/email-campaigns';
import { isUuid } from '../../../lib/workspace-validation';
import { WorkspaceError } from '../../../lib/record-scope';
import { ACTIVE_LEAD_STATUSES } from '../../../lib/lead-pipeline';
import { leadDeclinedContact } from '../../../lib/message-delivery';
import { getOwnGmailConnection } from '../../../lib/gmail-provider';
import { resendConfiguration, resendConfigured } from '@crm/shared/resend';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'campaigns.view');
    const id = request.nextUrl.searchParams.get('id');
    if (id) return NextResponse.json({ campaign: await readEmailCampaignDraft(db, session.user.id, id) }, { headers });
    const result = await db.from('email_campaign_drafts').select('*').eq('created_by', session.user.id)
      .neq('status', 'archived').order('updated_at', { ascending: false }).limit(100);
    if (result.error) throw databaseError(result.error);
    const [leads, clients] = await Promise.all([
      db.from('leads')
        .select('id,full_name,email,business,industry,status,account_id,form_payload')
        .is('archived_at', null).in('status', [...ACTIVE_LEAD_STATUSES])
        .order('created_at', { ascending: false }).limit(1000)
        .returns<Array<{ id: string; full_name: string; email: string | null; business: string | null;
          industry: string | null; status: string; account_id: string | null; form_payload: unknown }>>(),
      db.from('clients')
        .select('id,full_name,email,email_consent,preferred_channel,account_type')
        .order('created_at', { ascending: false }).limit(1000)
        .returns<Array<{ id: string; full_name: string | null; email: string | null; email_consent: boolean | null;
          preferred_channel: string | null; account_type: string | null }>>(),
    ]);
    if (leads.error) throw databaseError(leads.error);
    if (clients.error) throw databaseError(clients.error);
    const addresses = [...new Set([...(leads.data ?? []), ...(clients.data ?? [])].map((row) => row.email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email)))];
    const blockedEmails = new Set<string>();
    if (addresses.length) {
      const [optOuts, suppressions] = await Promise.all([
        db.from('outreach_opt_outs').select('email').in('email', addresses),
        db.from('email_suppressions').select('email').in('email', addresses),
      ]);
      if (optOuts.error) throw databaseError(optOuts.error);
      if (suppressions.error) throw databaseError(suppressions.error);
      for (const row of [...(optOuts.data ?? []), ...(suppressions.data ?? [])]) blockedEmails.add(row.email.toLowerCase());
    }
    const validEmail = (email: string): boolean => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && !blockedEmails.has(email);
    const eligibleAccounts = (clients.data ?? []).filter((client) => {
      const email = client.email?.trim().toLowerCase() ?? '';
      const preferred = (client.preferred_channel ?? '').trim().toLowerCase();
      return validEmail(email) && (Boolean(client.email_consent) || preferred === 'email' || preferred === 'both');
    }).map(({ id, full_name, email, account_type }) => ({
      id, kind: 'client' as const, full_name: full_name?.trim() || email!.trim(), email: email!.trim(),
      status: account_type ?? 'client', company: null,
    }));
    const accountIds = new Set(eligibleAccounts.map((account) => account.id));
    const eligibleLeads = (leads.data ?? []).filter((lead) => {
      const email = lead.email?.trim().toLowerCase() ?? '';
      return validEmail(email) && !leadDeclinedContact(lead.form_payload) && !(lead.account_id && accountIds.has(lead.account_id));
    }).map(({ id: leadId, full_name, email, status, business, industry }) => ({
      id: leadId, kind: 'lead' as const, full_name, email: email!.trim(), status, company: business ?? industry,
    }));
    let gmailReady = false;
    try { gmailReady = (await getOwnGmailConnection(db, session.user.id))?.status === 'connected'; }
    catch { gmailReady = false; }
    return NextResponse.json({
      campaigns: result.data ?? [],
      eligibleLeads: [...eligibleLeads, ...eligibleAccounts],
      providerReadiness: { gmail: gmailReady, resend: resendConfigured(resendConfiguration(process.env)) },
    }, { headers });
  } catch (error) {
    return workspaceApiError(error, 'email-campaigns/read');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'campaigns.send');
    const body = await workspaceBody(request);
    const existingId = typeof body.id === 'string' ? body.id : null;
    if (existingId && !isUuid(existingId)) throw new WorkspaceError('Choose a valid campaign draft.', 400);
    if (body.action === 'launched') {
      if (!existingId || !isUuid(existingId)) throw new WorkspaceError('Choose a valid campaign draft.', 400);
      const providerCampaignId = typeof body.provider_campaign_id === 'string' ? body.provider_campaign_id : '';
      const launched = await db.from('email_campaign_drafts').update({
        status: 'launched', provider_campaign_id: providerCampaignId || null, updated_at: new Date().toISOString(),
      }).eq('id', existingId).eq('created_by', session.user.id).eq('status', 'review').select('*').single();
      if (launched.error) throw databaseError(launched.error);
      return NextResponse.json({ campaign: launched.data }, { headers });
    }
    const values = parseEmailCampaignInput(body.campaign);
    const query = existingId
      ? db.from('email_campaign_drafts').update({ ...values, updated_at: new Date().toISOString() })
        .eq('id', existingId).eq('created_by', session.user.id).in('status', ['draft', 'review']).select('*').single()
      : db.from('email_campaign_drafts').insert({ ...values, created_by: session.user.id }).select('*').single();
    const result = await query;
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ campaign: result.data }, { status: existingId ? 200 : 201, headers });
  } catch (error) {
    return workspaceApiError(error, 'email-campaigns/save');
  }
}
