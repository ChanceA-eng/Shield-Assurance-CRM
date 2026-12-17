import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { mineFilter } from '../../../../lib/record-owners';
import { retentionOpportunities, applyRetentionDecisions, openRetentionSuggestions, reprioritizeRetentionOpportunity, type RetentionAsset } from '../../../../lib/retention-opportunities';
import { retentionDecisions } from '../../../../lib/retention-book';
import { centerRows, retentionSummary, DEFAULT_RETENTION_RISK, type CenterAccount, type CenterPolicy, type CenterReview, type RetentionRiskSettings, type RenewalOffer } from '../../../../lib/retention-center';
import { getAgencyTimeZone } from '../../../../lib/automation-settings';
import { staffRecordScope } from '../../../../lib/staff-records';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError } from '../../../../lib/workspace-api';
import { hasTeamPermission } from '../../../../lib/team-request-access';
import { retentionWriteScope } from '../../../../lib/retention-access';
import { retentionExposures } from '../../../../lib/retention-exposures';
import { sharedOpportunityBook } from '../../../../lib/shared-opportunity-book';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const scope = staffRecordScope(session.teamAccess, 'policies');
  if (!scope) return NextResponse.json({ message: 'Account and policy access is required.' }, { status: 403 });
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  const view = request.nextUrl.searchParams.get('view') ?? 'renewals';
  const summary = request.nextUrl.searchParams.get('summary') ?? 'false';
  const risk = request.nextUrl.searchParams.get('risk') ?? 'all';
  const search = (request.nextUrl.searchParams.get('q') ?? '').trim();
  const page = Number(request.nextUrl.searchParams.get('page') ?? 0);
  if (!['renewals', 'overdue'].includes(view) || !['all', 'high', 'unknown'].includes(risk) || !['true', 'false'].includes(summary)
    || (summary === 'true' && (search || risk !== 'all'))
    || search.length > 100 || !Number.isSafeInteger(page) || page < 0
    || page > Math.floor(Number.MAX_SAFE_INTEGER / 25) - 1) {
    return NextResponse.json({ message: 'Choose a valid renewal view, search and page.' }, { status: 400 });
  }
  try {
    const timeZone = await getAgencyTimeZone(db);
    const configResult = await db.from('retention_center_settings').select('premium_percent,premium_dollars,revision')
      .eq('id', 1).single<RetentionRiskSettings>();
    let settings = configResult.data;
    let setupWarning: string | null = null;
    if (configResult.error) {
      if (configResult.error.code !== 'PGRST205' && configResult.error.code !== '42P01') throw databaseError(configResult.error);
      settings = DEFAULT_RETENTION_RISK;
      setupWarning = 'Retention settings are not installed. The default 10% threshold is in use. Apply migration 20261211140000_retention_center to configure thresholds.';
    }
    if (!settings) throw new WorkspaceError('Retention risk settings are missing. Contact your administrator.', 503);
    const accounts: CenterAccount[] = [];
    for (let offset = 0; ; offset += 500) {
      let query = db.from('clients').select('id,full_name,account_type,agent_user_id').order('id').range(offset, offset + 499);
      if (scope === 'assigned') query = query.or(mineFilter(session.user.id));
      if (search) query = query.ilike('full_name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
      const result = await query.returns<CenterAccount[]>();
      if (result.error) throw databaseError(result.error);
      accounts.push(...result.data);
      if (result.data.length < 500) break;
    }
    const policies: CenterPolicy[] = [];
    const reviews: CenterReview[] = [];
    const assets: RetentionAsset[] = [];
    for (let start = 0; start < accounts.length; start += 100) {
      const ids = accounts.slice(start, start + 100).map((account) => account.id);
      for (let offset = 0; ; offset += 500) {
        const result = await db.from('policies')
          .select('id,client_id,account_id,insured_name,policy_number,carrier,line_of_business,premium,status,effective_date,expiration_date,renewal_date,prior_policy_id')
          .in('client_id', ids).order('id').range(offset, offset + 499).returns<CenterPolicy[]>();
        if (result.error) throw databaseError(result.error);
        if (result.data.some((item) => item.account_id && item.account_id !== item.client_id)) {
          throw new WorkspaceError('A policy has conflicting account links. Correct the policy record before using Retention.', 409);
        }
        policies.push(...result.data);
        if (result.data.length < 500) break;
      }
      for (let offset = 0; ; offset += 500) {
        const result = await db.from('client_assets').select('id,client_id,asset_type,updated_at')
          .in('client_id', ids).is('archived_at', null).order('id').range(offset, offset + 499).returns<RetentionAsset[]>();
        if (result.error) throw databaseError(result.error);
        assets.push(...result.data);
        if (result.data.length < 500) break;
      }
    }
    const now = new Date();
    const decisions = await retentionDecisions(db, accounts.map((account) => account.id));
    const shared = await sharedOpportunityBook(db, session.user.id, session.teamAccess, accounts.map((account) => account.id), now);
    const research = await retentionExposures(db, accounts.map((account) => account.id), hasTeamPermission(session.teamAccess, 'leads.prospect'), now);
    const opportunities = applyRetentionDecisions(retentionOpportunities(accounts, policies, now, assets, research.exposures), decisions.decisions, shared.items)
      .map((item) => reprioritizeRetentionOpportunity({ ...item, suggestions: openRetentionSuggestions(item.suggestions) }));
    const selectedView = view === 'overdue' ? 'overdue' : 'renewals';
    const candidates = centerRows(accounts, policies, [], opportunities, selectedView, now, timeZone);
    const allCandidates = summary === 'true'
      ? [...candidates, ...centerRows(accounts, policies, [], opportunities, selectedView === 'renewals' ? 'overdue' : 'renewals', now, timeZone)]
      : candidates;
    const candidateIds = allCandidates.flatMap((row) => row.renewals.map((entry) => entry.policy.id));
    const offers: RenewalOffer[] = [];
    let reviewWarning: string | null = null;
    for (let start = 0; start < candidateIds.length; start += 100) {
      const ids = candidateIds.slice(start, start + 100);
      if (!setupWarning) {
        for (let offset = 0; ; offset += 500) {
          const result = await db.from('retention_renewal_offers')
            .select('id,account_id,policy_id,renewal_term,carrier,premium,effective_date,expiration_date,limits,deductibles,source_reference,revision,updated_at')
            .in('policy_id', ids).order('id').range(offset, offset + 499).returns<RenewalOffer[]>();
          if (result.error) throw databaseError(result.error);
          offers.push(...result.data);
          if (result.data.length < 500) break;
        }
      }
      for (let offset = 0; !reviewWarning; offset += 500) {
        const result = await db.from('renewal_reviews')
          .select('id,policy_id,renewal_term,status,assigned_to,notes,follow_up_date,next_policy_id,version')
          .in('policy_id', ids).order('id').range(offset, offset + 499).returns<CenterReview[]>();
        if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
          reviewWarning = 'Renewal reviews are unavailable. Apply migration 20261105260000_renewal_review_lifecycle to enable review status and history.';
          break;
        }
        if (result.error) throw databaseError(result.error);
        reviews.push(...result.data);
        if (result.data.length < 500) break;
      }
    }
    if (summary === 'true') {
      const upcoming = centerRows(accounts, policies, reviews, opportunities, 'renewals', now, timeZone, settings, offers);
      const overdue = centerRows(accounts, policies, reviews, opportunities, 'overdue', now, timeZone, settings, offers);
      return NextResponse.json({ summary: retentionSummary(upcoming, overdue, opportunities, !decisions.warning && !shared.warning,
        !reviewWarning, !research.warning, !setupWarning), setup_warning: setupWarning, review_warning: reviewWarning,
        decision_warning: decisions.warning, shared_warning: shared.warning, exposure_warning: research.warning }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const rows = centerRows(accounts, policies, reviews, opportunities, selectedView, now, timeZone, settings, offers)
      .filter((row) => risk === 'all' || row.renewals.some((entry) => entry.premium_risk === risk));
    const access = session.teamAccess;
    const canEditOffers = !!(await retentionWriteScope(db, session.user.id, access));
    const canEditSettings = access?.mode === 'legacy' ? canEditOffers : hasTeamPermission(access, 'agency.manage');
    return NextResponse.json({ items: rows.slice(page * 25, page * 25 + 25), total: rows.length, page,
      settings, viewer_id: session.user.id, can_edit_settings: canEditSettings, can_edit_offers: canEditOffers, can_edit_decisions: canEditOffers,
      can_assign_review: canEditOffers && hasTeamPermission(access, 'accounts.assign'),
      setup_warning: setupWarning, review_warning: reviewWarning, decision_warning: decisions.warning, shared_warning: shared.warning, exposure_warning: research.warning },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'retention/renewals');
  }
}
