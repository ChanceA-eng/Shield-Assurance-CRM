'use client';

import * as Dialog from '@radix-ui/react-dialog';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import SectionLayout from '../../components/crm/SectionLayout';
import { Card, CardBody } from '../../components/ui/Card';
import { workspaceFetch } from '../../lib/workspace-fetch';
import type { CenterRow, CenterRenewal, RetentionRiskSettings, RetentionSummary } from '../../lib/retention-center';
import { summarizePremiums } from '../../lib/retention-premium';
import type { RetentionOpportunity, RetentionSuggestion } from '../../lib/retention-opportunities';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { canTransitionRenewalReview, isRenewalReviewStatus, type RenewalReviewStatus } from '../../lib/renewal-review';

type View = 'renewals' | 'overdue' | 'opportunities';
interface Result<T> { items: T[]; total: number; page: number; decision_warning?: string | null; shared_warning?: string | null; exposure_warning?: string | null;
  can_edit_decisions?: boolean; can_assign_review?: boolean; viewer_id?: string }
interface RenewalResult extends Result<CenterRow> {
  settings: RetentionRiskSettings;
  can_edit_settings: boolean;
  can_edit_offers: boolean;
  can_assign_review: boolean;
  setup_warning: string | null;
  review_warning: string | null;
}
type Selection = { kind: 'renewal'; row: CenterRow } | { kind: 'opportunity'; row: RetentionOpportunity };
const money = (value: number): string => value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function RetentionPage(): JSX.Element {
  const [name, setName] = useState('');
  const [query, setQuery] = useState<{ search: string; view: View; page: number }>({ search: '', view: 'renewals', page: 0 });
  const [renewals, setRenewals] = useState<RenewalResult | null>(null);
  const [opportunities, setOpportunities] = useState<Result<RetentionOpportunity> | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [summary, setSummary] = useState<RetentionSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [includeClosed, setIncludeClosed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [risk, setRisk] = useState<'all' | 'high' | 'unknown'>('all');
  const [offerDirty, setOfferDirty] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<string | null>(null);
  const [editingSuggestion, setEditingSuggestion] = useState<string | null>(null);
  const [editingReview, setEditingReview] = useState<string | null>(null);
  const { confirmDiscard, markSaved } = useUnsavedChanges(selection !== null && offerDirty);
  useEffect(() => {
    let active = true;
    setSummary(null); setSummaryError('');
    void workspaceFetch<{ summary: RetentionSummary }>('/api/retention/renewals?summary=true')
      .then((data) => { if (active) setSummary(data.summary); })
      .catch((failure: unknown) => { if (active) setSummaryError(failure instanceof Error ? failure.message : 'Summary could not be loaded.'); });
    return () => { active = false; };
  }, [retry]);
  useEffect(() => {
    let active = true;
    setRenewals(null); setOpportunities(null); setError('');
    const params = new URLSearchParams({ q: query.search, page: String(query.page) });
    if (query.view === 'opportunities') {
      params.set('include_closed', String(includeClosed));
      void workspaceFetch<Result<RetentionOpportunity>>(`/api/retention?${params}`)
        .then((data) => { if (active) setOpportunities(data); })
        .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Opportunities could not be loaded.'); });
    } else {
      params.set('view', query.view);
      params.set('risk', risk);
      void workspaceFetch<RenewalResult>(`/api/retention/renewals?${params}`)
        .then((data) => { if (active) setRenewals(data); })
        .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Renewals could not be loaded.'); });
    }
    return () => { active = false; };
  }, [query, retry, includeClosed, risk]);
  const result = query.view === 'opportunities' ? opportunities : renewals;
  return <SectionLayout title="Retention">
    <h2 className="mb-4 text-2xl font-bold text-cui-text">Retention</h2>
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Retention summary">
      {[
        { label: 'Renewals · 90 days', value: summary?.renewing_policies, detail: summary ? `${summary.renewing_clients} clients` : 'Policies', color: 'crm-stat-primary' },
        { label: 'Sales opportunity', value: summary?.sales_clients_without_renewal, detail: 'Clients', color: 'crm-stat-info' },
        { label: 'High premium increase', value: summary?.high_premium_clients, detail: 'Clients with recorded increases', color: 'crm-stat-warning' },
        { label: 'Past due', value: summary?.overdue_policies, detail: 'Policies to investigate', color: 'crm-stat-secondary' },
      ].map((stat) => <div key={stat.label} className={`crm-stat min-w-0 ${stat.color}`}>
        <span className="crm-stat-label">{stat.label}</span>
        <strong className={`crm-stat-value break-words ${summaryError || stat.value === null ? 'text-lg' : ''}`}>{summaryError || stat.value === null
          ? 'Unavailable' : stat.value === undefined ? '—' : stat.value.toLocaleString('en-US')}</strong>
        <span className="mt-1 text-xs text-cui-muted">{stat.detail}</span>
      </div>)}
    </div>
    {summaryError ? <p role="alert" className="mb-4 text-sm text-cui-danger">Summary: {summaryError} <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button></p> : null}
    <div className="grid items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
    <aside aria-label="Retention filters"><Card><CardBody>
      <h3 className="mb-3 hidden font-semibold lg:block">Filters</h3>
      <button type="button" className="crm-button w-full justify-between lg:hidden" aria-expanded={filtersOpen}
        aria-controls="retention-filter-controls" onClick={() => setFiltersOpen((open) => !open)}>Filters <span aria-hidden="true">{filtersOpen ? '−' : '+'}</span></button>
      <form id="retention-filter-controls" className={`${filtersOpen ? 'mt-3 grid' : 'hidden'} gap-3 lg:mt-0 lg:grid`} onSubmit={(event) => {
        event.preventDefault(); setQuery((current) => ({ ...current, search: name.trim(), page: 0 }));
      }}>
        <fieldset aria-label="Retention views" className="grid gap-2">
          <legend className="mb-2 text-sm font-bold">View</legend>
          {([
            ['renewals', 'Renewals · 90 days'],
            ['overdue', 'Past due'],
            ['opportunities', 'Sales opportunities'],
          ] as const).map(([view, label]) => <button key={view} type="button"
            className={`crm-button w-full text-left ${query.view === view ? 'font-bold ring-2 ring-cui-primary' : ''}`}
            aria-pressed={query.view === view}
            onClick={() => setQuery((current) => ({ ...current, view, page: 0 }))}>{label}</button>)}
        </fieldset>
        <label className="text-sm font-bold">Search clients
          <input type="search" className="crm-input mt-1" maxLength={100} value={name}
            placeholder="Search clients" onChange={(event) => setName(event.target.value)} />
        </label>
        {query.view !== 'opportunities' ? <label className="text-sm font-bold">Premium risk
          <select className="crm-input mt-1" value={risk} onChange={(event) => {
            const value = event.target.value;
            if (value === 'all' || value === 'high' || value === 'unknown') { setRisk(value); setQuery((current) => ({ ...current, page: 0 })); }
          }}><option value="all">All</option><option value="high">High</option><option value="unknown">Unknown</option></select>
        </label> : null}
        {query.view === 'opportunities' ? <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={includeClosed}
          onChange={(event) => { setIncludeClosed(event.target.checked); setQuery((current) => ({ ...current, page: 0 })); }} /> Show closed decisions</label> : null}
        <button type="submit" className="crm-button">Search</button>
      </form>
    </CardBody></Card></aside>
    <Card><CardBody>
      {renewals?.setup_warning ? <p role="status" className="mt-3 text-sm text-cui-warning">{renewals.setup_warning}</p> : null}
      {renewals?.review_warning ? <p role="status" className="mt-3 text-sm text-cui-warning">{renewals.review_warning}</p> : null}
      {result?.decision_warning ? <p role="status" className="mt-3 text-sm text-cui-warning">{result.decision_warning}</p> : null}
      {result?.exposure_warning ? <p role="status" className="mt-3 text-sm text-cui-warning">{result.exposure_warning}</p> : null}
      {result?.shared_warning ? <p role="status" className="mt-3 text-sm text-cui-warning">{result.shared_warning}</p> : null}
      {renewals?.can_edit_settings && !renewals.setup_warning ? <RiskSettings key={renewals.settings.revision}
        settings={renewals.settings} onSaved={() => setRetry((value) => value + 1)} /> : null}
      {error ? <p role="alert" className="mt-4 text-sm text-cui-danger">{error} <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button></p>
        : !result ? <p role="status" className="mt-4 text-sm text-cui-muted">Loading retention data...</p>
          : !result.items.length ? <p className="mt-4 text-sm text-cui-muted">{result.total
            ? 'No clients on this page. Go back to see the remaining clients.'
            : query.view === 'renewals' ? 'No renewals found in the next 90 days.'
              : query.view === 'overdue' ? 'No past-due policies found.' : 'No sales opportunities found in recorded policies.'}</p>
            : <p className="mt-4 text-sm text-cui-muted">{result.total} {result.total === 1 ? 'client' : 'clients'}</p>}
      {renewals && renewals.items.length > 0 ? <div className="mt-3 overflow-x-auto rounded-lg border border-cui-border" role="region" aria-label="Retention renewals" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="bg-cui-light text-cui-muted"><tr>
            <th className="p-3">Client</th><th className="p-3">Policies</th><th className="p-3">Next renewal</th>
            <th className="p-3">Current premium</th><th className="p-3">Renewal premium</th><th className="p-3">Change</th>
            <th className="p-3">Premium risk</th><th className="p-3">Opportunities</th><th className="p-3">Review</th>
          </tr></thead>
          <tbody>{renewals.items.map((row) => {
            const totals = summarizePremiums(row.renewals);
            const high = row.renewals.some((entry) => entry.premium_risk === 'high');
            const unknown = row.renewals.some((entry) => entry.premium_risk === 'unknown');
            const hasNextTerm = row.renewals.some((entry) => entry.offer || entry.next_policies.length);
            const attention = [...new Set(row.renewals.flatMap((entry) => entry.signals)
              .filter((signal) => signal !== 'Renewal premium not recorded or not comparable'))];
            return <tr key={row.account_id} className="border-t border-cui-border">
              <td className="p-3"><button type="button" className="font-semibold text-cui-primary-strong hover:underline"
                onClick={() => setSelection({ kind: 'renewal', row })}>{row.account_name}</button></td>
              <td className="p-3">{row.renewals.length} due / {row.active_policies} active{row.active_policies_unknown
                ? ` · ${row.active_policies_unknown} unverified` : ''}</td>
              <td className="p-3 whitespace-nowrap">{row.renewal_on}<span className="block text-xs text-cui-muted">{row.renewals[0].days_remaining < 0
                ? `${Math.abs(row.renewals[0].days_remaining)} days past due` : `${row.renewals[0].days_remaining} days remaining`}</span></td>
              <td className="p-3 whitespace-nowrap">{totals.current === null ? 'Unavailable' : money(totals.current)}</td>
              <td className="p-3 whitespace-nowrap">{totals.renewal === null ? totals.partial ? 'Partial' : hasNextTerm ? 'Not comparable' : 'Not recorded' : money(totals.renewal)}</td>
              <td className="p-3 whitespace-nowrap">{totals.change === null ? totals.partial ? 'Partial' : 'Not comparable' : `${totals.change > 0 ? '+' : ''}${money(totals.change)}`}</td>
              <td className="p-3">{high ? 'High' : unknown ? 'Unknown' : 'Below thresholds'}
                {attention.map((signal) => <span key={signal} className="block text-xs text-cui-muted">{signal}</span>)}</td>
              <td className="p-3">{row.suggestions.length ? row.suggestions.map((suggestion) => suggestion.title).join(', ') : 'None recorded'}</td>
              <td className="p-3">{renewals.review_warning ? 'Unavailable' : row.renewals.length === 1 ? (row.renewals[0].review?.status ?? 'Not started').replaceAll('_', ' ') : 'View policies'}
                {row.renewals.length === 1 && row.renewals[0].review?.assigned_to ? <span className="block text-xs text-cui-muted">
                  {row.renewals[0].review.assigned_to === result?.viewer_id ? 'You' : 'Assigned'}</span> : null}</td>
            </tr>;
          })}</tbody>
        </table>
      </div> : null}
      {opportunities && opportunities.items.length > 0 ? <div className="mt-3 overflow-x-auto rounded-lg border border-cui-border" role="region" aria-label="Sales opportunities" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="bg-cui-light text-cui-muted"><tr><th className="p-3">Client</th><th className="p-3">Recorded policies</th>
            <th className="p-3">Priority</th><th className="p-3">Review</th><th className="p-3">Owner</th></tr></thead>
          <tbody>{opportunities.items.map((row) => <tr key={row.account_id} className="border-t border-cui-border">
            <td className="p-3"><button type="button" className="font-semibold text-cui-primary-strong hover:underline"
              onClick={() => setSelection({ kind: 'opportunity', row })}>{row.account_name}</button></td>
            <td className="p-3">{row.recorded_policy_count}</td>
            <td className="p-3">{row.priority.reason}</td>
            <td className="p-3">{row.suggestions.map((suggestion) => suggestion.title).join(', ')}</td>
            <td className="p-3">{row.assigned_to ? row.assigned_to === result?.viewer_id ? 'You' : 'Assigned' : 'Unassigned'}</td>
          </tr>)}</tbody>
        </table>
      </div> : null}
      {result && (query.page > 0 || (query.page + 1) * 25 < result.total) ? <nav className="mt-4 flex items-center gap-2" aria-label="Retention pages">
        <button type="button" className="crm-button" disabled={query.page === 0} onClick={() => setQuery((current) => ({ ...current, page: current.page - 1 }))}>Previous</button>
        <span className="text-sm">Page {query.page + 1}</span>
        <button type="button" className="crm-button" disabled={(query.page + 1) * 25 >= result.total}
          onClick={() => setQuery((current) => ({ ...current, page: current.page + 1 }))}>Next</button>
      </nav> : null}
    </CardBody></Card>
    </div>
    <Dialog.Root open={selection !== null} onOpenChange={(open) => {
      if (!open && confirmDiscard()) { setSelection(null); setOfferDirty(false); setEditingPolicy(null); setEditingSuggestion(null); setEditingReview(null); }
    }}>
      {selection ? <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg bg-white p-5 shadow-xl" aria-describedby={undefined}>
          <div className="flex items-start justify-between gap-3">
            <div><Dialog.Title className="text-lg font-bold">{selection.row.account_name}</Dialog.Title>
              <Link className="text-sm text-cui-primary-strong hover:underline" href={`/clients/${selection.row.account_id}`}>Open account</Link></div>
            <Dialog.Close className="crm-button" aria-label="Close client details">Close</Dialog.Close>
          </div>
          {selection.kind === 'renewal' ? <section className="mt-5">
            <h3 className="font-semibold">Policies</h3>
            <div className="mt-2 space-y-3">{selection.row.renewals.map((entry) => <article key={entry.policy.id} className="rounded-lg border border-cui-border p-3 text-sm">
              <p className="font-semibold">{entry.policy.line_of_business} · {entry.policy.carrier} {entry.policy.policy_number ? `· ${entry.policy.policy_number}` : ''}</p>
              <p className="mt-1 text-cui-muted">Renewal {entry.renewal_on} · {entry.days_remaining < 0 ? `${Math.abs(entry.days_remaining)} days past due` : `${entry.days_remaining} days remaining`}</p>
              <p className="text-cui-muted">Policy status: {entry.policy.status?.replaceAll('_', ' ') ?? 'Unknown'} · Current term: {entry.policy.effective_date ?? 'Unknown'} to {entry.policy.expiration_date ?? 'Unknown'}</p>
              <p className="mt-2">Current premium: {entry.policy.premium === null ? 'Unavailable' : money(Number(entry.policy.premium))}</p>
              {entry.comparison ? <p>{entry.comparison.source === 'issued' ? 'Issued next term' : 'Recorded offer'}: {money(entry.comparison.renewal)} · Change: {entry.comparison.change > 0 ? '+' : ''}{money(entry.comparison.change)}
                {entry.comparison.percent === null ? ' · percentage unavailable (zero current premium)' : ` (${entry.comparison.percent > 0 ? '+' : ''}${entry.comparison.percent}%)`}</p>
                : <p className="text-cui-muted">Renewal premium not recorded or not comparable.</p>}
              {entry.offer ? <p className="text-cui-muted">Offer: {entry.offer.carrier} · {entry.offer.effective_date} to {entry.offer.expiration_date} · Source: {entry.offer.source_reference}
                {entry.offer.limits ? ` · Limits: ${entry.offer.limits}` : ''}{entry.offer.deductibles ? ` · Deductibles: ${entry.offer.deductibles}` : ''}</p> : null}
              <CoverageComparison entry={entry} accountId={selection.row.account_id} />
              <p>Premium risk: {entry.premium_risk === 'high' ? 'High' : entry.premium_risk === 'unknown' ? 'Unknown' : 'Below thresholds'}</p>
              {entry.risk_reasons.map((reason) => <p key={reason} className="text-cui-muted">{reason}</p>)}
              {entry.signals.map((signal) => <p key={signal} className="text-cui-muted">{signal}</p>)}
              <p className="mt-2">Review: {renewals?.review_warning ? 'Unavailable' : (entry.review?.status ?? 'Not started').replaceAll('_', ' ')}</p>
              {entry.review?.assigned_to ? <p>Owner: {entry.review.assigned_to === result?.viewer_id ? 'You' : 'Assigned'}</p> : null}
              {entry.review?.follow_up_date ? <p>Follow-up: {entry.review.follow_up_date}</p> : null}
              {entry.review?.notes ? <p className="mt-1 whitespace-pre-wrap">{entry.review.notes}</p> : null}
              {entry.review ? <ReviewHistory reviewId={entry.review.id} /> : null}
              {renewals?.can_edit_offers && !renewals.review_warning ? <>
                <button type="button" className="mt-3 mr-4 font-semibold text-cui-primary-strong hover:underline" onClick={() => {
                  if ((editingPolicy || editingSuggestion || editingReview) && !confirmDiscard()) return;
                  setOfferDirty(false); setEditingPolicy(null); setEditingSuggestion(null);
                  setEditingReview(editingReview === entry.policy.id ? null : entry.policy.id);
                }}>{entry.review ? 'Update review' : 'Start review'}</button>
                {editingReview === entry.policy.id ? <ReviewEditor entry={entry} accountId={selection.row.account_id}
                  canAssign={renewals.can_assign_review} onDirty={() => setOfferDirty(true)} onSaved={() => {
                  markSaved(); setOfferDirty(false); setEditingReview(null); setSelection(null); setRetry((value) => value + 1);
                }} /> : null}
              </> : null}
              {renewals?.can_edit_offers && !renewals.setup_warning ? <>
                <button type="button" className="mt-3 font-semibold text-cui-primary-strong hover:underline" onClick={() => {
                  if ((editingPolicy || editingSuggestion || editingReview) && !confirmDiscard()) return;
                  setOfferDirty(false); setEditingSuggestion(null); setEditingReview(null); setEditingPolicy(editingPolicy === entry.policy.id ? null : entry.policy.id);
                }}>{entry.offer ? 'Edit renewal offer' : 'Record renewal offer'}</button>
                {editingPolicy === entry.policy.id ? <OfferEditor entry={entry} accountId={selection.row.account_id} onDirty={() => setOfferDirty(true)} onSaved={() => {
                  markSaved(); setOfferDirty(false); setEditingPolicy(null); setSelection(null); setRetry((value) => value + 1);
                }} /> : null}
              </> : null}
            </article>)}</div>
          </section> : null}
          <section className="mt-5">
            <h3 className="font-semibold">Sales opportunities</h3>
            {selection.kind === 'opportunity' && (selection.row.recorded_assets.vehicles || selection.row.recorded_assets.properties
              || selection.row.recorded_assets.equipment || selection.row.recorded_assets.drivers) ? <p className="mt-2 text-sm text-cui-muted">
              Recorded assets: {[
                selection.row.recorded_assets.vehicles ? `${selection.row.recorded_assets.vehicles} vehicles` : null,
                selection.row.recorded_assets.properties ? `${selection.row.recorded_assets.properties} properties` : null,
                selection.row.recorded_assets.equipment ? `${selection.row.recorded_assets.equipment} equipment records` : null,
                selection.row.recorded_assets.drivers ? `${selection.row.recorded_assets.drivers} drivers` : null,
              ].filter(Boolean).join(', ')}</p> : null}
            {selection.row.suggestions.length ? <ul className="mt-2 space-y-2">{selection.row.suggestions.map((suggestion) => <li key={suggestion.type} className="rounded-lg bg-cui-body p-3 text-sm">
              <p className="font-semibold">{suggestion.title}</p><p className="mt-1 text-cui-muted">{suggestion.evidence}</p>
              <p className="mt-1">{suggestion.question}</p>
              <p className="mt-1">Status: {suggestion.decision?.disposition.replaceAll('_', ' ') ?? 'Not reviewed'} · Owner: {
                (suggestion.decision?.assigned_to ?? selection.row.assigned_to)
                  ? (suggestion.decision?.assigned_to ?? selection.row.assigned_to) === result?.viewer_id ? 'You' : 'Assigned' : 'Unassigned'}</p>
              {suggestion.sharedConflict ? <p role="status" className="mt-1 text-cui-warning">Linked decision changed. Review again.</p> : null}
              {result?.can_edit_decisions && !result.decision_warning ? <>
                <button type="button" className="mt-2 font-semibold text-cui-primary-strong hover:underline" onClick={() => {
                  if ((editingPolicy || editingSuggestion || editingReview) && !confirmDiscard()) return;
                  setOfferDirty(false); setEditingPolicy(null); setEditingReview(null); setEditingSuggestion(editingSuggestion === suggestion.type ? null : suggestion.type);
                }}>Update opportunity</button>
                {editingSuggestion === suggestion.type ? <DecisionEditor suggestion={suggestion} accountId={selection.row.account_id} canAssign={!!result.can_assign_review}
                  onDirty={() => setOfferDirty(true)} onSaved={() => {
                    markSaved(); setOfferDirty(false); setEditingSuggestion(null); setSelection(null); setRetry((value) => value + 1);
                  }} /> : null}
              </> : null}
            </li>)}</ul> : <p className="mt-2 text-sm text-cui-muted">No suggestions from recorded coverage.</p>}
            <p className="mt-2 text-xs text-cui-muted">Unrecorded coverage may be held elsewhere; confirm needs and eligibility.</p>
          </section>
        </Dialog.Content>
      </Dialog.Portal> : null}
    </Dialog.Root>
  </SectionLayout>;
}

const reviewStatuses: Array<{ value: RenewalReviewStatus; label: string }> = [
  { value: 'in_review', label: 'In review' }, { value: 'remarketing', label: 'Remarketing' },
  { value: 'retained', label: 'Retained' }, { value: 'renewed', label: 'Renewed' },
  { value: 'non_renewed', label: 'Non-renewed' }, { value: 'cancelled', label: 'Cancelled' },
];

type CoverageDetails = { limits: string | null; deductibles: string | null; confirmed_on: string | null; reference: string | null };
function CoverageComparison({ entry, accountId }: { entry: CenterRenewal; accountId: string }): JSX.Element {
  const [data, setData] = useState<{ current: CoverageDetails | null; next: CoverageDetails | null } | null>(null);
  const [error, setError] = useState('');
  const useOffer = entry.comparison?.source === 'offer' || (!entry.next_policies.length && !!entry.offer);
  const nextId = !useOffer && entry.next_policies.length === 1 ? entry.next_policies[0].id : null;
  return <details className="mt-2" onToggle={(event) => {
    if (!event.currentTarget.open || data) return;
    setError('');
    const params = new URLSearchParams({ account_id: accountId, policy_id: entry.policy.id });
    if (nextId) params.set('next_policy_id', nextId);
    void workspaceFetch<{ current: CoverageDetails | null; next: CoverageDetails | null }>(`/api/retention/comparison?${params}`)
      .then(setData).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Coverage details could not be loaded.'));
  }}><summary className="cursor-pointer font-semibold text-cui-primary-strong">Compare coverage details</summary>
    {error ? <p role="alert" className="text-cui-danger">{error} Close and reopen to retry.</p>
      : !data ? <p>Loading coverage details...</p>
        : <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div><p className="font-semibold">Current confirmed term</p>
            <p className="whitespace-pre-wrap">Limits: {data.current?.limits ?? 'Unavailable'}</p>
            <p className="whitespace-pre-wrap">Deductibles: {data.current?.deductibles ?? 'Unavailable'}</p>
            {data.current?.reference ? <p className="text-cui-muted">Source: {data.current.reference}</p> : null}
          </div>
          <div><p className="font-semibold">{useOffer ? 'Recorded offer' : nextId ? 'Issued next term' : 'Next term'}</p>
            <p className="whitespace-pre-wrap">Limits: {(useOffer ? entry.offer?.limits : data.next?.limits) || 'Unavailable'}</p>
            <p className="whitespace-pre-wrap">Deductibles: {(useOffer ? entry.offer?.deductibles : data.next?.deductibles) || 'Unavailable'}</p>
            {!useOffer && data.next?.reference ? <p className="text-cui-muted">Source: {data.next.reference}</p> : null}
          </div>
          {((data.current?.limits && (useOffer ? entry.offer?.limits : data.next?.limits)
            && data.current.limits.trim() !== (useOffer ? entry.offer?.limits : data.next?.limits)?.trim())
            || (data.current?.deductibles && (useOffer ? entry.offer?.deductibles : data.next?.deductibles)
              && data.current.deductibles.trim() !== (useOffer ? entry.offer?.deductibles : data.next?.deductibles)?.trim()))
            ? <p className="font-semibold text-cui-warning sm:col-span-2">Recorded coverage details differ; review the terms.</p> : null}
          <p className="text-cui-muted sm:col-span-2">Compare recorded text manually. Missing details do not establish that coverage was removed.</p>
        </div>}
  </details>;
}

function ReviewEditor({ entry, accountId, canAssign, onDirty, onSaved }: {
  entry: CenterRenewal; accountId: string; canAssign: boolean; onDirty: () => void; onSaved: () => void;
}): JSX.Element {
  const review = entry.review;
  const [status, setStatus] = useState<RenewalReviewStatus>(isRenewalReviewStatus(review?.status) ? review.status : 'in_review');
  const [notes, setNotes] = useState(review?.notes ?? '');
  const [followUp, setFollowUp] = useState(review?.follow_up_date ?? '');
  const [nextPolicy, setNextPolicy] = useState(review?.next_policy_id ?? '');
  const [assignment, setAssignment] = useState('');
  const [members, setMembers] = useState<Array<{ user_id: string; email: string; active: boolean }>>([]);
  const [assignmentError, setAssignmentError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!canAssign) return;
    let active = true;
    void workspaceFetch<{ members?: Array<{ user_id: string; email: string; active: boolean }> } | null>(
      `/api/agency/assignment?record_type=client&record_id=${encodeURIComponent(accountId)}`)
      .then((response) => { if (active) setMembers((response?.members ?? []).filter((member) => member.active)); })
      .catch((failure: unknown) => { if (active) setAssignmentError(failure instanceof Error ? failure.message : 'Owners could not be loaded.'); });
    return () => { active = false; };
  }, [accountId, canAssign]);
  return <form className="mt-3 grid gap-3 sm:grid-cols-2" onChange={onDirty} onSubmit={(event) => {
    event.preventDefault(); setSaving(true); setError('');
    const identifiers = review ? { id: review.id, version: review.version } : { policy_id: entry.policy.id, renewal_term: entry.renewal_on };
    void workspaceFetch('/api/renewals/reviews', { method: review ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...identifiers, status, notes, follow_up_date: followUp || null,
        next_policy_id: status === 'renewed' ? nextPolicy || null : null, assign_to_me: assignment === 'me',
        ...(assignment && assignment !== 'me' ? { assigned_to: assignment } : {}) }) })
      .then(onSaved).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Review could not be saved.'))
      .finally(() => setSaving(false));
  }}>
    {review ? <label>Status<select className="crm-input mt-1 block w-full" value={status}
      onChange={(event) => { if (isRenewalReviewStatus(event.target.value)) setStatus(event.target.value); }}>
      {reviewStatuses.filter((option) => canTransitionRenewalReview(review.status, option.value)).map((option) =>
        <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label> : <p>A new review starts as In review. Save it before recording an outcome.</p>}
    <label>Follow-up date<input type="date" className="crm-input mt-1 block w-full" value={followUp} onChange={(event) => setFollowUp(event.target.value)} /></label>
    {status === 'renewed' ? <label className="sm:col-span-2">Issued next policy<select required className="crm-input mt-1 block w-full" value={nextPolicy} onChange={(event) => setNextPolicy(event.target.value)}>
      <option value="">Select issued policy</option>{entry.next_policies.map((policy) => <option key={policy.id} value={policy.id}>{policy.carrier} {policy.policy_number ?? policy.id}</option>)}
    </select></label> : null}
    <label className="sm:col-span-2">Notes and outcome reason<textarea required={status === 'non_renewed' || status === 'cancelled'}
      maxLength={4000} className="crm-input mt-1 block w-full" value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    <label>Owner<select className="crm-input mt-1 block w-full" value={assignment} onChange={(event) => setAssignment(event.target.value)}>
      <option value="">{review ? 'Keep current owner' : 'Assign to me'}</option>
      {review ? <option value="me">Assign to me</option> : null}
      {members.map((member) => <option key={member.user_id} value={member.user_id}>{member.email}</option>)}
    </select></label>
    {assignmentError ? <p role="alert" className="text-cui-danger">{assignmentError} You can still assign the review to yourself.</p> : null}
    <div className="sm:col-span-2"><button className="crm-button" disabled={saving}>{saving ? 'Saving...' : 'Save review'}</button>
      {error ? <p role="alert" className="mt-2 text-cui-danger">{error}</p> : null}</div>
  </form>;
}

function ReviewHistory({ reviewId }: { reviewId: string }): JSX.Element {
  const [events, setEvents] = useState<Array<{ id: string; to_status: string; created_at: string; snapshot: Record<string, unknown> }> | null>(null);
  const [error, setError] = useState('');
  return <details className="mt-2" onToggle={(event) => {
    if (!event.currentTarget.open || events) return;
    setError('');
    void workspaceFetch<{ events: Array<{ id: string; to_status: string; created_at: string; snapshot: Record<string, unknown> }> }>(
      `/api/retention/review-history?id=${encodeURIComponent(reviewId)}`)
      .then((response) => setEvents(response.events))
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'History could not be loaded.'));
  }}><summary className="cursor-pointer font-semibold text-cui-primary-strong">Review history</summary>
    {error ? <p role="alert" className="text-cui-danger">{error} Close and reopen to retry.</p>
      : !events ? <p>Loading history...</p>
        : <ul className="mt-2 space-y-2">{events.map((event) => <li key={event.id}>
          <p>{event.created_at.slice(0, 10)} · {event.to_status.replaceAll('_', ' ')}</p>
          {typeof event.snapshot.notes === 'string' && event.snapshot.notes ? <p className="whitespace-pre-wrap">{event.snapshot.notes}</p> : null}
        </li>)}</ul>}
  </details>;
}

function DecisionEditor({ suggestion, accountId, canAssign, onDirty, onSaved }: {
  suggestion: RetentionSuggestion; accountId: string; canAssign: boolean; onDirty: () => void; onSaved: () => void;
}): JSX.Element {
  const [disposition, setDisposition] = useState(suggestion.decision?.disposition ?? 'follow_up');
  const [notes, setNotes] = useState(suggestion.decision?.notes ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [assignedTo, setAssignedTo] = useState('');
  const [members, setMembers] = useState<Array<{ user_id: string; email: string; active: boolean }>>([]);
  const [assignmentError, setAssignmentError] = useState('');
  const links = suggestion.sharedReviews ?? (suggestion.shared ? [suggestion.shared] : []);
  const shareDecision = links.length > 0 && links.every((item) => item.canEdit);
  useEffect(() => {
    if (!canAssign || shareDecision) return;
    let active = true;
    void workspaceFetch<{ members?: Array<{ user_id: string; email: string; active: boolean }> } | null>(
      `/api/agency/assignment?record_type=client&record_id=${encodeURIComponent(accountId)}`)
      .then((response) => { if (active) setMembers((response?.members ?? []).filter((member) => member.active)); })
      .catch((failure: unknown) => { if (active) setAssignmentError(failure instanceof Error ? failure.message : 'Owners could not be loaded.'); });
    return () => { active = false; };
  }, [accountId, canAssign, shareDecision]);
  return <form className="mt-3 space-y-2" onChange={onDirty} onSubmit={(event) => {
    event.preventDefault(); setSaving(true); setError('');
    const entries = links.map((item) => ({ lead_id: item.match.leadId, lead_type: item.match.leadType,
      lead_evidence: item.match.leadEvidence, account_evidence: item.match.accountEvidence,
      lead_revision: item.leadRevision, account_revision: item.accountRevision, revision: item.revision }));
    const body = shareDecision ? links.length === 1 ? { ...entries[0], account_id: accountId, disposition, notes }
      : { account_id: accountId, account_type: suggestion.type, entries, disposition, notes }
      : { account_id: accountId, suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
        disposition, notes, revision: suggestion.decision_revision, ...(assignedTo ? { assigned_to: assignedTo } : {}) };
    const url = shareDecision ? `/api/leads/opportunities/shared-decisions${links.length > 1 ? '/batch' : ''}` : '/api/retention/decisions';
    void workspaceFetch(url,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(onSaved).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Opportunity could not be saved.'))
      .finally(() => setSaving(false));
  }}>
    <label className="block">Decision<select className="crm-input mt-1 block w-full" value={disposition}
      onChange={(event) => {
        const value = event.target.value;
        if (value === 'follow_up' || value === 'qualified' || value === 'reviewed' || value === 'outside_coverage' || value === 'not_suitable') setDisposition(value);
      }}>
      <option value="follow_up">Follow up</option><option value="qualified">Qualified</option><option value="reviewed">Reviewed</option>
      <option value="outside_coverage">Coverage elsewhere</option><option value="not_suitable">Not suitable</option>
    </select></label>
    <label className="block">Notes (optional)<textarea className="crm-input mt-1 block w-full" maxLength={2000}
      value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    {!shareDecision ? <label className="block">Owner<select className="crm-input mt-1 block w-full" value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)}>
      <option value="">Assign to me</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.email}</option>)}
    </select></label> : null}
    {assignmentError ? <p role="alert" className="text-cui-danger">{assignmentError} You can still assign this to yourself.</p> : null}
    <button className="crm-button" disabled={saving}>{saving ? 'Saving...' : 'Save decision'}</button>
    {error ? <p role="alert" className="text-cui-danger">{error}</p> : null}
  </form>;
}

function OfferEditor({ entry, accountId, onDirty, onSaved }: { entry: CenterRenewal; accountId: string; onDirty: () => void; onSaved: () => void }): JSX.Element {
  const offer = entry.offer;
  const [carrier, setCarrier] = useState(offer?.carrier ?? entry.policy.carrier);
  const [premium, setPremium] = useState(offer ? String(offer.premium) : '');
  const [effective, setEffective] = useState(offer?.effective_date ?? entry.renewal_on);
  const [expiration, setExpiration] = useState(offer?.expiration_date ?? '');
  const [source, setSource] = useState(offer?.source_reference ?? '');
  const [limits, setLimits] = useState(offer?.limits ?? '');
  const [deductibles, setDeductibles] = useState(offer?.deductibles ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  return <div className="mt-3">
    <form className="mt-3 grid gap-3 sm:grid-cols-2" onChange={onDirty} onSubmit={(event) => {
      event.preventDefault(); setSaving(true); setError('');
      void workspaceFetch('/api/retention/offers', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: accountId, policy_id: entry.policy.id, renewal_term: entry.renewal_on,
          carrier, premium: Number(premium), effective_date: effective, expiration_date: expiration,
          source_reference: source, limits, deductibles, revision: offer?.revision ?? null }) })
        .then(onSaved).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Offer could not be saved.'))
        .finally(() => setSaving(false));
    }}>
      <label>Carrier<input required maxLength={160} className="crm-input mt-1 block w-full" value={carrier} onChange={(event) => setCarrier(event.target.value)} /></label>
      <label>Premium<input required type="number" min="0" step="0.01" className="crm-input mt-1 block w-full" value={premium} onChange={(event) => setPremium(event.target.value)} /></label>
      <label>Effective date<input required type="date" className="crm-input mt-1 block w-full" value={effective} onChange={(event) => setEffective(event.target.value)} /></label>
      <label>Expiration date<input required type="date" className="crm-input mt-1 block w-full" value={expiration} onChange={(event) => setExpiration(event.target.value)} /></label>
      <label className="sm:col-span-2">Offer source<input required maxLength={500} className="crm-input mt-1 block w-full" value={source} onChange={(event) => setSource(event.target.value)} /></label>
      <label>Limits (optional)<textarea maxLength={4000} className="crm-input mt-1 block w-full" value={limits} onChange={(event) => setLimits(event.target.value)} /></label>
      <label>Deductibles (optional)<textarea maxLength={4000} className="crm-input mt-1 block w-full" value={deductibles} onChange={(event) => setDeductibles(event.target.value)} /></label>
      <div className="sm:col-span-2"><button className="crm-button" disabled={saving}>{saving ? 'Saving...' : 'Save offer'}</button>
        {error ? <p role="alert" className="mt-2 text-cui-danger">{error}</p> : null}</div>
    </form>
    <p className="mt-2 text-cui-muted">Saving an offer does not issue or bind a policy.</p>
  </div>;
}

function RiskSettings({ settings, onSaved }: { settings: RetentionRiskSettings; onSaved: () => void }): JSX.Element {
  const [percent, setPercent] = useState(String(settings.premium_percent));
  const [dollars, setDollars] = useState(settings.premium_dollars === null ? '' : String(settings.premium_dollars));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer font-semibold text-cui-primary-strong">Premium risk settings</summary>
    <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault();
      setSaving(true); setError('');
      void workspaceFetch('/api/retention/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ premium_percent: Number(percent), premium_dollars: dollars === '' ? null : Number(dollars), revision: settings.revision }) })
        .then(onSaved).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Settings could not be saved.'))
        .finally(() => setSaving(false));
    }}>
      <label className="font-semibold">Increase threshold (%)
        <input required type="number" min="0" max="10000" step="0.01" className="crm-input mt-1 block"
          value={percent} onChange={(event) => setPercent(event.target.value)} />
      </label>
      <label className="font-semibold">Increase threshold ($, optional)
        <input type="number" min="0" step="0.01" className="crm-input mt-1 block"
          value={dollars} onChange={(event) => setDollars(event.target.value)} />
      </label>
      <button className="crm-button" disabled={saving}>{saving ? 'Saving...' : 'Save thresholds'}</button>
      {error ? <p role="alert" className="text-cui-danger">{error}</p> : null}
    </form>
  </details>;
}
