"use client";

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  Cell,
  Funnel,
  FunnelChart,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import SectionLayout from '../../components/crm/SectionLayout';
import { CRM_COLORS } from '../../lib/crm-colors';
import AgentPerformanceReport from '../../components/crm/AgentPerformanceReport';

type ReportsRange = 'mtd' | 'ytd' | 'qtd' | '12m';
type ReportSlug = 'production' | 'renewals' | 'claims' | 'endorsements' | 'leads' | 'carriers';

interface ReportCard {
  id: ReportSlug;
  title: string;
  href: `/reports/${ReportSlug}`;
  summary: string;
}

interface ReportsPayload {
  filters: {
    range: ReportsRange;
    carrier: string;
    start: string;
    end: string;
  };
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
  reportCards: ReportCard[];
  drilldowns: {
    policies: Array<{ id: string; insured_name?: string; carrier?: string; premium?: number; effective_date?: string; renewal_date?: string; status?: string }>;
    claims: Array<{ id: string; type?: string; status?: string; date_of_loss?: string; policies?: { insured_name?: string; carrier?: string } | null }>;
    endorsements: Array<{ id: string; type?: string; status?: string; effective_date?: string; policies?: { insured_name?: string; carrier?: string } | null }>;
    leads: Array<{ id: string; full_name?: string; status?: string; line_of_business?: string; source?: string }>;
  };
}

const reportCards: ReportCard[] = [
  { id: 'production', title: 'Production Report', href: '/reports/production', summary: 'Written premium and production by period.' },
  { id: 'renewals', title: 'Renewals Report', href: '/reports/renewals', summary: 'Policies coming due by window and carrier.' },
  { id: 'claims', title: 'Claims Report', href: '/reports/claims', summary: 'Open claims by status and recent activity.' },
  { id: 'endorsements', title: 'Endorsements Report', href: '/reports/endorsements', summary: 'Open service changes and completion rate.' },
  { id: 'leads', title: 'Leads Pipeline Report', href: '/reports/leads', summary: 'Lead velocity by stage and source.' },
  { id: 'carriers', title: 'Carrier Mix Report', href: '/reports/carriers', summary: 'Distribution of premium and count by carrier.' },
];

function metricTone(index: number): string {
  const tones = ['crm-stat-primary', 'crm-stat-success', 'crm-stat-info', 'crm-stat-danger', 'crm-stat-warning'];
  return tones[index % tones.length];
}

function formatCurrency(value: number): string {
  return `$${value.toLocaleString()}`;
}

function formatDate(value?: string): string {
  if (!value) return '--';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString();
}

export default function ReportsPage(): JSX.Element {
  const [range, setRange] = useState<ReportsRange>('mtd');
  const [carrier, setCarrier] = useState('all');
  const [data, setData] = useState<ReportsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [performanceAccess, setPerformanceAccess] = useState(false);
  const requestId = useRef(0);

  const fetchReports = useCallback(async (): Promise<void> => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ range, carrier });
      const res = await fetch(`/api/reports?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? 'Reports could not be loaded. Refresh the page to try again.');
      }
      const payload = (await res.json()) as ReportsPayload;
      if (requestId.current === currentRequest) setData(payload);
    } catch (loadError) {
      if (requestId.current === currentRequest) {
        setError(loadError instanceof Error ? loadError.message : 'Reports could not be loaded. Refresh the page to try again.');
      }
    } finally {
      if (requestId.current === currentRequest) setLoading(false);
    }
  }, [range, carrier]);

  useEffect(() => {
    void fetchReports();
    return () => { requestId.current += 1; };
  }, [fetchReports]);

  const carriers = useMemo(() => data?.carrierOptions ?? [], [data]);

  return (
    <SectionLayout title="Reports">
      <div className="mb-4 rounded-2xl border border-cui-border bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-cui-text">Reports</h2>
          </div>

          <div className="flex flex-wrap gap-2">
            <select aria-label="Reporting period" className="crm-input w-auto" value={range} onChange={(e) => setRange(e.target.value as ReportsRange)}>
              <option value="mtd">MTD</option>
              <option value="ytd">YTD</option>
              <option value="qtd">QTD</option>
              <option value="12m">Last 12 Months</option>
            </select>

            <select aria-label="Carrier filter" className="crm-input w-auto" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
              <option value="all">All Carriers</option>
              {carriers.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <button type="button" onClick={() => void fetchReports()} className="crm-button-primary">
              Refresh
            </button>
          </div>
        </div>
      </div>

      {error ? <div role="alert" className="mb-3 rounded-lg border border-cui-danger/30 bg-cui-danger/10 px-3 py-2 text-sm text-cui-text">{error}</div> : null}
      {loading ? <div role="status" aria-label="Loading reports" className="h-24 rounded-xl border border-cui-border bg-cui-light" /> : null}

      {!loading && !error && data ? (
        <div className="space-y-5">
          <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
            {[
              { label: 'MTD Premium', value: formatCurrency(data.metrics.mtd_written_premium), helper: 'Policies effective this month', href: '/reports/production' as const },
              { label: 'Active Clients', value: data.metrics.active_clients.toLocaleString(), helper: 'Live client count', href: '/reports/leads' as const },
              { label: 'Active Policies', value: data.metrics.active_policies.toLocaleString(), helper: 'Policies in force', href: '/reports/production' as const },
              { label: 'Open Claims', value: data.metrics.open_claims.toLocaleString(), helper: 'Claims needing attention', href: '/reports/claims' as const },
              { label: 'Open Endorsements', value: data.metrics.open_endorsements.toLocaleString(), helper: 'Service changes pending', href: '/reports/endorsements' as const },
            ].map((metric, index) => (
              <Link key={metric.label} href={metric.href} className={`crm-stat transition hover:-translate-y-0.5 hover:shadow-lg ${metricTone(index)}`}>
                <div>
                  <p className="crm-stat-label">{metric.label}</p>
                  <p className="crm-stat-value">{metric.value}</p>
                  <p className="mt-1 text-xs text-cui-muted">{metric.helper}</p>
                </div>
              </Link>
            ))}
          </section>

          <AgentPerformanceReport range={range} carrier={carrier} onAccessChange={setPerformanceAccess} />

          <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm xl:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-cui-text">Premium Trend</h3>
                <Link href="/reports/production" aria-label="Open Premium Trend report" className="text-xs font-semibold text-cui-primary-strong hover:underline">
                  Open report
                </Link>
              </div>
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
            </article>

            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-cui-text">Carrier Mix</h3>
                <Link href="/reports/carriers" aria-label="Open Carrier Mix report" className="text-xs font-semibold text-cui-primary-strong hover:underline">
                  Open report
                </Link>
              </div>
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
            </article>

            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-cui-text">Claims Status</h3>
                <Link href="/reports/claims" aria-label="Open Claims Status report" className="text-xs font-semibold text-cui-primary-strong hover:underline">
                  Open report
                </Link>
              </div>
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
            </article>

            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-cui-text">Lead Pipeline</h3>
                <Link href="/reports/leads" aria-label="Open Lead Pipeline report" className="text-xs font-semibold text-cui-primary-strong hover:underline">
                  Open report
                </Link>
              </div>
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
            </article>
          </section>

          <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
              <h3 className="text-sm font-semibold text-cui-text">Production Drilldown</h3>
              <div className="mt-3 space-y-2 text-sm">
                {data.drilldowns.policies.slice(0, 5).map((policy) => (
                  <div key={policy.id} className="rounded-xl border border-cui-border bg-cui-light px-3 py-2">
                    <p className="font-semibold text-cui-text">{policy.insured_name ?? 'Unnamed policy'}</p>
                    <p className="text-xs text-cui-muted">
                      {policy.carrier ?? '--'} · {formatCurrency(policy.premium ?? 0)} · {formatDate(policy.effective_date)}
                    </p>
                  </div>
                ))}
              </div>
            </article>

            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
              <h3 className="text-sm font-semibold text-cui-text">Claims Drilldown</h3>
              <div className="mt-3 space-y-2 text-sm">
                {data.drilldowns.claims.slice(0, 5).map((claim) => (
                  <div key={claim.id} className="rounded-xl border border-cui-border bg-cui-light px-3 py-2">
                    <p className="font-semibold text-cui-text">{claim.policies?.insured_name ?? 'Unknown insured'}</p>
                    <p className="text-xs text-cui-muted">
                      {claim.policies?.carrier ?? '--'} · {claim.type ?? 'Claim'} · {claim.status ?? 'open'}
                    </p>
                  </div>
                ))}
              </div>
            </article>

            <article className="rounded-2xl border border-cui-light bg-white p-4 shadow-sm">
              <h3 className="text-sm font-semibold text-cui-text">Report Cards</h3>
              <div className="mt-3 space-y-2">
                {performanceAccess ? <a href="#agent-performance" className="block rounded-xl border border-cui-border bg-cui-light px-3 py-2 hover:bg-cui-body">
                  <p className="font-semibold text-cui-text">Team / Agent Performance</p>
                  <p className="text-xs text-cui-muted">Recorded production and task performance.</p>
                </a> : null}
                {reportCards.map((card) => (
                  <Link key={card.id} href={card.href} className="block rounded-xl border border-cui-border bg-cui-light px-3 py-2 hover:bg-cui-body">
                    <p className="font-semibold text-cui-text">{card.title}</p>
                    <p className="text-xs text-cui-muted">{card.summary}</p>
                  </Link>
                ))}
              </div>
            </article>
          </section>
        </div>
      ) : null}
    </SectionLayout>
  );
}