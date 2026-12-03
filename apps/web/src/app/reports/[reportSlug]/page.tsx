"use client";

import Link from 'next/link';
import type { Route } from 'next';
import { notFound, useParams } from 'next/navigation';
import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, Cell, Funnel, FunnelChart, LabelList, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import SectionLayout from '../../../components/crm/SectionLayout';
import { CRM_COLORS } from '../../../lib/crm-colors';

type ReportSlug = 'production' | 'renewals' | 'claims' | 'endorsements' | 'leads' | 'carriers';
type ReportsRange = 'mtd' | 'ytd' | 'qtd' | '12m';

interface ReportsPayload {
  metrics: {
    mtd_written_premium: number;
    ytd_written_premium: number;
    active_clients: number;
    active_policies: number;
    open_claims: number;
    open_endorsements: number;
  };
  premiumTrend: Array<{ month: string; premium: number }>;
  carrierMix: Array<{ carrier: string; count: number; premium: number }>;
  carrierOptions: string[];
  claimsStatus: Array<{ status: string; value: number; color: string }>;
  leadPipeline: Array<{ stage: string; value: number; color: string }>;
  drilldowns: {
    policies: Array<{ id: string; insured_name?: string; carrier?: string; premium?: number; effective_date?: string; renewal_date?: string; status?: string }>;
    claims: Array<{ id: string; type?: string; status?: string; date_of_loss?: string; policies?: { insured_name?: string; carrier?: string } | null }>;
    endorsements: Array<{ id: string; type?: string; status?: string; effective_date?: string; policies?: { insured_name?: string; carrier?: string } | null }>;
    leads: Array<{ id: string; full_name?: string; status?: string; line_of_business?: string; source?: string }>;
  };
}

interface ReportDetailRow {
  id: string;
  account_id: string | null;
  insured_name: string | null;
  carrier: string | null;
  premium: number | null;
  effective_date: string | null;
  renewal_date: string | null;
  status: string | null;
  type: string | null;
  date_of_loss: string | null;
  full_name: string | null;
  line_of_business: string | null;
  source: string | null;
  count: number | null;
}

interface ReportDetailPayload {
  rows: ReportDetailRow[];
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  filters: { start: string; end: string; renewalStart?: string; renewalEnd?: string };
}

const titles: Record<ReportSlug, string> = {
  production: 'Production Report',
  renewals: 'Renewals Report',
  claims: 'Claims Report',
  endorsements: 'Endorsements Report',
  leads: 'Leads Pipeline Report',
  carriers: 'Carrier Mix Report',
};

const reportColumns: Record<ReportSlug, string[]> = {
  production: ['Insured', 'Carrier', 'Premium', 'Effective', 'Status'],
  renewals: ['Insured', 'Carrier', 'Renewal', 'Premium', 'Status'],
  claims: ['Insured', 'Carrier', 'Type', 'Status', 'Loss Date'],
  endorsements: ['Insured', 'Carrier', 'Type', 'Status', 'Effective'],
  leads: ['Name', 'Stage', 'LOB', 'Source'],
  carriers: ['Carrier', 'Policies', 'Premium'],
};

function formatCurrency(value: number): string {
  return `$${value.toLocaleString()}`;
}

function formatDate(value?: string | null): string {
  if (!value) return '--';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString();
}

function recordHref(slug: ReportSlug, row: ReportDetailRow): string | null {
  if (!row.account_id) return null;
  if (slug === 'leads') return `/clients/workspace?lead=${encodeURIComponent(row.id)}`;
  const type = slug === 'claims' ? 'claim' : slug === 'endorsements' ? 'endorsement' : 'policy';
  return `/clients/${encodeURIComponent(row.account_id)}?${new URLSearchParams({ context_type: type, context_id: row.id })}`;
}

function linkedRecordName(slug: ReportSlug, row: ReportDetailRow, label: string | null): React.ReactNode {
  const href = recordHref(slug, row);
  return href ? <Link className="underline" href={href as Route}>{label ?? '--'}</Link> : label ?? '--';
}

export default function ReportSlugPage(): JSX.Element {
  const params = useParams<{ reportSlug: ReportSlug }>();
  const slug = params.reportSlug;
  const [range, setRange] = useState<ReportsRange>('ytd');
  const [carrier, setCarrier] = useState('all');
  const [data, setData] = useState<ReportsPayload | null>(null);
  const [detail, setDetail] = useState<ReportDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [summaryReload, setSummaryReload] = useState(0);
  const [detailReload, setDetailReload] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async (): Promise<void> => {
      setLoading(true);
      setError(null);
      const selectedCarrier = slug === 'leads' ? 'all' : carrier;
      try {
        const query = new URLSearchParams({ range, carrier: selectedCarrier });
        const response = await fetch(`/api/reports?${query}`, { cache: 'no-store' });
        const payload = (await response.json()) as ReportsPayload & { message?: string };
        if (!response.ok) throw new Error(payload.message ?? 'Report could not be loaded. Refresh and retry.');
        if (active) setData(payload);
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Report could not be loaded. Refresh and retry.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [range, carrier, slug, summaryReload]);

  useEffect(() => {
    let active = true;
    const load = async (): Promise<void> => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const query = new URLSearchParams({
          range,
          carrier: slug === 'leads' ? 'all' : carrier,
          page: String(page),
        });
        const response = await fetch(`/api/reports/${slug}?${query}`, { cache: 'no-store' });
        const payload = (await response.json()) as ReportDetailPayload & { message?: string };
        if (!response.ok) throw new Error(payload.message ?? 'Report details could not be loaded. Refresh and retry.');
        if (active) setDetail(payload);
      } catch (loadError) {
        if (active) setDetailError(loadError instanceof Error ? loadError.message : 'Report details could not be loaded. Refresh and retry.');
      } finally {
        if (active) setDetailLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [range, carrier, page, slug, detailReload]);

  const title = titles[slug];

  const content = useMemo(() => {
    if (!detail) return null;

    switch (slug) {
      case 'production':
        return detail.rows.map((policy) => (
          <tr key={policy.id} className="border-t border-cui-light">
            <td className="px-3 py-2 font-semibold text-cui-text">{linkedRecordName(slug, policy, policy.insured_name)}</td>
            <td className="px-3 py-2">{policy.carrier ?? '--'}</td>
            <td className="px-3 py-2">{formatCurrency(policy.premium ?? 0)}</td>
            <td className="px-3 py-2">{formatDate(policy.effective_date)}</td>
            <td className="px-3 py-2">{policy.status ?? '--'}</td>
          </tr>
        ));
      case 'renewals':
        return detail.rows.map((policy) => (
            <tr key={policy.id} className="border-t border-cui-light">
              <td className="px-3 py-2 font-semibold text-cui-text">{linkedRecordName(slug, policy, policy.insured_name)}</td>
              <td className="px-3 py-2">{policy.carrier ?? '--'}</td>
              <td className="px-3 py-2">{formatDate(policy.renewal_date)}</td>
              <td className="px-3 py-2">{formatCurrency(policy.premium ?? 0)}</td>
              <td className="px-3 py-2">{policy.status ?? '--'}</td>
            </tr>
        ));
      case 'claims':
        return detail.rows.map((claim) => (
          <tr key={claim.id} className="border-t border-cui-light">
            <td className="px-3 py-2 font-semibold text-cui-text">{linkedRecordName(slug, claim, claim.insured_name)}</td>
            <td className="px-3 py-2">{claim.carrier ?? '--'}</td>
            <td className="px-3 py-2">{claim.type ?? '--'}</td>
            <td className="px-3 py-2">{claim.status ?? '--'}</td>
            <td className="px-3 py-2">{formatDate(claim.date_of_loss ?? undefined)}</td>
          </tr>
        ));
      case 'endorsements':
        return detail.rows.map((endorsement) => (
          <tr key={endorsement.id} className="border-t border-cui-light">
            <td className="px-3 py-2 font-semibold text-cui-text">{linkedRecordName(slug, endorsement, endorsement.insured_name)}</td>
            <td className="px-3 py-2">{endorsement.carrier ?? '--'}</td>
            <td className="px-3 py-2">{endorsement.type ?? '--'}</td>
            <td className="px-3 py-2">{endorsement.status ?? '--'}</td>
            <td className="px-3 py-2">{formatDate(endorsement.effective_date)}</td>
          </tr>
        ));
      case 'leads':
        return detail.rows.map((lead) => (
          <tr key={lead.id} className="border-t border-cui-light">
            <td className="px-3 py-2 font-semibold text-cui-text">{linkedRecordName(slug, lead, lead.full_name)}</td>
            <td className="px-3 py-2">{lead.status ?? '--'}</td>
            <td className="px-3 py-2">{lead.line_of_business ?? '--'}</td>
            <td className="px-3 py-2">{lead.source ?? '--'}</td>
          </tr>
        ));
      case 'carriers':
        return detail.rows.map((row) => (
          <tr key={row.id} className="border-t border-cui-light">
            <td className="px-3 py-2 font-semibold text-cui-text">{row.carrier ?? '--'}</td>
            <td className="px-3 py-2">{row.count ?? 0}</td>
            <td className="px-3 py-2">{formatCurrency(row.premium ?? 0)}</td>
          </tr>
        ));
      default:
        return null;
    }
  }, [detail, slug]);

  if (!Object.prototype.hasOwnProperty.call(titles, slug)) notFound();

  return (
    <SectionLayout title={title}>
      <div className="mb-4 flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-cui-border bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          {slug !== 'renewals' ? (
            <select aria-label="Reporting period" className="crm-input w-auto" value={range} onChange={(event) => { setRange(event.target.value as ReportsRange); setPage(1); }}>
              <option value="mtd">MTD</option>
              <option value="ytd">YTD</option>
              <option value="qtd">QTD</option>
              <option value="12m">Last 12 Months</option>
            </select>
          ) : null}
          {slug !== 'leads' ? (
            <select aria-label="Carrier filter" className="crm-input w-auto" value={carrier} onChange={(event) => { setCarrier(event.target.value); setPage(1); }}>
              <option value="all">All Carriers</option>
              {data?.carrierOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          ) : null}
          <a
            href={`/api/reports/${slug}?${new URLSearchParams({ range, carrier: slug === 'leads' ? 'all' : carrier, format: 'csv' })}`}
            className="crm-button"
          >
            Export full CSV
          </a>
          <Link href="/reports" className="crm-button-primary">
            Back to Reports
          </Link>
        </div>
      </div>

      {error ? <div role="alert" className="mb-3 rounded-lg border border-cui-danger/30 bg-cui-danger/10 px-3 py-2 text-sm text-cui-text">
        {error} <button type="button" className="font-semibold underline" onClick={() => setSummaryReload((current) => current + 1)}>Retry report summary</button>
      </div> : null}
      {slug === 'renewals' && !detailLoading && !detailError && detail ? <p className="mb-3 text-xs text-cui-muted">Upcoming renewals from {formatDate(detail.filters.renewalStart)} through {formatDate(detail.filters.renewalEnd)}.</p> : null}
      <div className="space-y-4">
        {loading ? (
          <section aria-busy="true" className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <p role="status" className="sr-only">Loading report summary</p>
            {['MTD Premium', 'YTD Premium', 'Open Claims'].map((label) => (
              <div key={label} className="crm-stat crm-stat-primary">
                <p className="crm-stat-label">{label}</p>
                <div aria-hidden="true" className="mt-2 h-8 w-24 animate-pulse rounded bg-cui-light" />
              </div>
            ))}
          </section>
        ) : null}
        {!loading && !error && data ? (
          <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="crm-stat crm-stat-primary">
              <p className="crm-stat-label">MTD Premium</p>
              <p className="crm-stat-value">{formatCurrency(data.metrics.mtd_written_premium)}</p>
            </div>
            <div className="crm-stat crm-stat-info">
              <p className="crm-stat-label">YTD Premium</p>
              <p className="crm-stat-value">{formatCurrency(data.metrics.ytd_written_premium)}</p>
            </div>
            <div className="crm-stat crm-stat-warning">
              <p className="crm-stat-label">Open Claims</p>
              <p className="crm-stat-value">{data.metrics.open_claims}</p>
            </div>
          </section>
        ) : null}

        <section className={`grid grid-cols-1 gap-4 ${(loading || (data && !error)) && !['renewals', 'endorsements'].includes(slug) ? 'xl:grid-cols-2' : ''}`}>
          {loading && !['renewals', 'endorsements'].includes(slug) ? (
            <div aria-busy="true" className="rounded-2xl border border-cui-border bg-white p-4 shadow-card">
              <h3 className="mb-3 text-sm font-semibold text-cui-text">{slug === 'production' ? 'Premium Trend' : slug === 'claims' ? 'Claims Status' : slug === 'leads' ? 'Lead Pipeline' : 'Carrier Mix'}</h3>
              <div aria-hidden="true" className="h-72 animate-pulse rounded bg-cui-light/60" />
            </div>
          ) : null}
          {data && !loading && !error && !['renewals', 'endorsements'].includes(slug) ? (
            <div className="rounded-2xl border border-cui-border bg-white p-4 shadow-card">
              <h3 className="mb-3 text-sm font-semibold text-cui-text">{slug === 'production' ? 'Premium Trend' : slug === 'claims' ? 'Claims Status' : slug === 'leads' ? 'Lead Pipeline' : 'Carrier Mix'}</h3>
              {slug === 'carriers' ? (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.carrierMix}>
                      <XAxis dataKey="carrier" stroke={CRM_COLORS.muted} tickLine={false} axisLine={false} interval={0} angle={-10} height={60} />
                      <YAxis stroke={CRM_COLORS.muted} tickLine={false} axisLine={false} />
                      <Tooltip formatter={(value) => formatCurrency(Number(value))} />
                      <Bar dataKey="premium" fill={CRM_COLORS.primaryStrong} radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : slug === 'claims' ? (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={data.claimsStatus} dataKey="value" nameKey="status" innerRadius={62} outerRadius={94} paddingAngle={3}>
                        {data.claimsStatus.map((entry) => (
                          <Cell key={entry.status} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : slug === 'production' ? (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.premiumTrend}>
                      <XAxis dataKey="month" stroke={CRM_COLORS.muted} tickLine={false} axisLine={false} />
                      <YAxis stroke={CRM_COLORS.muted} tickLine={false} axisLine={false} />
                      <Tooltip formatter={(value) => formatCurrency(Number(value))} />
                      <Line type="monotone" dataKey="premium" stroke={CRM_COLORS.primaryStrong} strokeWidth={3} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <FunnelChart>
                      <Funnel dataKey="value" data={data.leadPipeline} isAnimationActive>
                        <LabelList dataKey="stage" position="right" fill={CRM_COLORS.text} />
                      </Funnel>
                      <Tooltip />
                    </FunnelChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          ) : null}

          <div className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
            <h3 className="mb-3 text-sm font-semibold text-cui-text">Matching records</h3>
            {detailError ? <div role="alert" className="mb-3 rounded-lg border border-cui-danger/30 bg-cui-danger/10 px-3 py-2 text-sm text-cui-text">
              {detailError} <button type="button" className="font-semibold underline" onClick={() => setDetailReload((current) => current + 1)}>Retry matching records</button>
            </div> : null}
            {detail?.rows.length ? <p className="mb-2 text-xs text-cui-muted sm:hidden">Swipe horizontally to see more matching record details.</p> : null}
            <div role="region" aria-label={`${title} matching records; scroll horizontally for more details`} tabIndex={0} className="overflow-x-auto rounded-xl border border-cui-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary">
              <table className="w-full text-left text-sm" aria-label={`${title} matching records`} aria-busy={detailLoading}>
                <thead className="bg-cui-light text-cui-muted">
                  <tr>{reportColumns[slug].map((column) => <th key={column} className="px-3 py-2">{column}</th>)}</tr>
                </thead>
                <tbody>
                  {detailLoading ? <tr><td colSpan={reportColumns[slug].length} className="px-3 py-5">
                    <span role="status" className="sr-only">Loading matching records</span>
                    <div aria-hidden="true" className="h-7 animate-pulse rounded bg-cui-light" />
                  </td></tr> : null}
                  {!detailLoading && !detailError && detail?.rows.length ? content : null}
                  {!detailLoading && !detailError && detail && !detail.rows.length ? (
                    <tr><td className="px-3 py-6 text-center text-cui-muted" colSpan={reportColumns[slug].length}>No matching records.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {!detailLoading && !detailError && detail ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-cui-muted">
                <span>{detail.total.toLocaleString()} matching records · Page {detail.page} of {Math.max(detail.pageCount, 1)}</span>
                <div className="flex gap-2">
                  <button type="button" disabled={detailLoading || page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="crm-button disabled:cursor-not-allowed">Previous</button>
                  <button type="button" disabled={detailLoading || page >= detail.pageCount} onClick={() => setPage((current) => current + 1)} className="crm-button disabled:cursor-not-allowed">Next</button>
                </div>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </SectionLayout>
  );
}
