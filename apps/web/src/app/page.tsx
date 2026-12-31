'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CircleDollarSign, ShieldAlert, Users } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import StatWidget from '../components/ui/StatWidget';
import SectionLayout from '../components/crm/SectionLayout';
import { workspaceFetch } from '../lib/workspace-fetch';
import type { DashboardData, DashboardRenewal } from '../lib/home-metrics';
import { useDashboardCountUp } from '../lib/use-dashboard-count-up';
import type { TaskTimeliness } from '../lib/task-timeliness';
import DailyRadar from '../components/dashboard/DailyRadar';
import CarrierQuickLaunch from '../components/dashboard/CarrierQuickLaunch';
import CarrierPortalLink from '../components/crm/CarrierPortalLink';
import AgencyTools from '../components/dashboard/AgencyTools';

type InitialSection = 'overview' | 'task-chart' | 'renewals' | 'members' | 'radar-tasks' | 'messages' | 'appointments' | 'charts';
const initialSections: InitialSection[] = ['overview', 'task-chart', 'renewals', 'members', 'radar-tasks', 'messages', 'appointments', 'charts'];
type Charts = {
  Premium: typeof import('../components/dashboard/PremiumChart').default;
  TaskTimeliness: typeof import('../components/dashboard/TaskTimelinessChart').default;
};

function currency(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function renewalDate(value: string | null): string {
  if (!value) return '--';
  const parsed = new Date(`${value}T12:00:00-07:00`);
  if (!Number.isFinite(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', year: 'numeric' }).format(parsed);
}

export default function DashboardPage(): JSX.Element {
  const [readyParts, setReadyParts] = useState<Set<InitialSection>>(() => new Set());
  const markReady = useCallback((part: InitialSection): void => {
    setReadyParts((current) => current.has(part) ? current : new Set([...current, part]));
  }, []);
  const dashboardReady = initialSections.every((part) => readyParts.has(part));
  const [charts, setCharts] = useState<Charts | null>(null);
  const [chartError, setChartError] = useState('');
  const [chartRevision, setChartRevision] = useState(0);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [tasks, setTasks] = useState<TaskTimeliness | null>(null);
  const [taskError, setTaskError] = useState('');
  const [taskLoading, setTaskLoading] = useState(true);
  const [taskRevision, setTaskRevision] = useState(0);
  const [renewals, setRenewals] = useState<DashboardRenewal[] | null>(null);
  const [renewalsError, setRenewalsError] = useState('');
  const [renewalsLoading, setRenewalsLoading] = useState(true);
  const [renewalsRevision, setRenewalsRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setChartError('');
    void Promise.all([import('../components/dashboard/PremiumChart'), import('../components/dashboard/TaskTimelinessChart')])
      .then(([premium, task]) => { if (active) setCharts({ Premium: premium.default, TaskTimeliness: task.default }); })
      .catch((failure: unknown) => { if (active) setChartError(failure instanceof Error ? failure.message : 'Dashboard charts could not be loaded.'); })
      .finally(() => { if (active) markReady('charts'); });
    return () => { active = false; };
  }, [chartRevision, markReady]);
  useEffect(() => {
    let active = true;
    setError('');
    void workspaceFetch<DashboardData>('/api/dashboard').then((result) => {
      if (active) setData(result);
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Dashboard data could not be loaded.');
    }).finally(() => { if (active) markReady('overview'); });
    return () => { active = false; };
  }, [revision, markReady]);
  useEffect(() => {
    let active = true;
    setTaskError(''); setTaskLoading(true);
    void workspaceFetch<{ tasks: TaskTimeliness | null }>('/api/dashboard?section=tasks').then((result) => {
      if (active) setTasks(result.tasks);
    }).catch((failure: unknown) => {
      if (active) setTaskError(failure instanceof Error ? failure.message : 'Task metrics could not be loaded.');
    }).finally(() => { if (active) { setTaskLoading(false); markReady('task-chart'); } });
    return () => { active = false; };
  }, [taskRevision, markReady]);
  useEffect(() => {
    let active = true;
    setRenewalsLoading(true); setRenewalsError('');
    void workspaceFetch<{ renewals: DashboardRenewal[] | null }>('/api/dashboard?section=renewals').then((result) => {
      if (active) setRenewals(result.renewals);
    }).catch((failure: unknown) => {
      if (active) setRenewalsError(failure instanceof Error ? failure.message : 'Renewals could not be loaded.');
    }).finally(() => { if (active) { setRenewalsLoading(false); markReady('renewals'); } });
    return () => { active = false; };
  }, [renewalsRevision, markReady]);
  const premiumCount = useDashboardCountUp(data?.policies?.total_written_premium ?? null);
  const leadCount = useDashboardCountUp(data?.leads?.active ?? null);
  const renewalCount = useDashboardCountUp(data?.policies?.renewals_30_days ?? null);
  const claimCount = useDashboardCountUp(data?.policies?.open_claims ?? null);
  const policies = data?.policies;
  const leads = data?.leads;
  return <SectionLayout title="Dashboard">
    {!dashboardReady && <div role="status" aria-label="Loading dashboard" className="space-y-4">
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">{[0, 1, 2, 3].map((item) =>
        <div key={item} className="h-24 animate-pulse rounded-xl bg-cui-light" />)}</div>
      <div className="grid gap-4 md:grid-cols-2">{[0, 1].map((item) =>
        <div key={item} className="h-52 animate-pulse rounded-2xl bg-cui-light" />)}</div>
    </div>}
    <div className="space-y-5" hidden={!dashboardReady}>
    {error && <p role="alert" className="rounded border border-cui-danger/40 bg-cui-danger/10 p-3 text-sm text-cui-danger">
      {error} <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button>
    </p>}
    {renewalsError && <p role="alert" className="rounded border border-cui-danger/40 bg-cui-danger/10 p-3 text-sm text-cui-danger">
      {renewalsError} <button type="button" className="underline" onClick={() => setRenewalsRevision((value) => value + 1)}>Retry renewals</button>
    </p>}
    {data && !policies && !leads && !tasks && !taskLoading && !taskError && <Card><CardBody><p className="text-sm text-cui-muted">No dashboard data is available for your current access.</p></CardBody></Card>}
    {(policies || leads) && <div className="grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-4">
      {policies && <StatWidget label={policies.scope === 'assigned' ? 'Assigned Written Premium' : 'Total Written Premium'} value={currency(premiumCount)} color="primary" icon={CircleDollarSign} href="/policies" />}
      {leads && <StatWidget label={leads.scope === 'assigned' ? 'Assigned Active Leads' : 'Active Leads'} value={String(Math.floor(leadCount))}
        color="info" icon={Users} href="/leads" footer={<p className="text-xs">{Math.round(leads.conversion * 100)}% conversion</p>} />}
      {policies && <StatWidget label={policies.scope === 'assigned' ? 'Assigned Renewals (30 Days)' : 'Renewals (30 Days)'} value={String(Math.floor(renewalCount))} color="warning" icon={CalendarClock} href="/renewals" />}
      {policies && <StatWidget label={policies.scope === 'assigned' ? 'Assigned Open Claims' : 'Open Claims'} value={String(Math.floor(claimCount))} color="danger" icon={ShieldAlert} href="/claims" />}
    </div>}
    {chartError ? <p role="alert" className="text-sm text-cui-danger">{chartError}{' '}
      <button type="button" className="underline" onClick={() => setChartRevision((value) => value + 1)}>Retry charts</button></p>
      : (policies || tasks || taskError) && <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-dashboard-charts>
      {policies && <Card>
        <CardHeader>Written Premium - Last 12 Months</CardHeader>
        <CardBody>{policies.written_premium_series.some((item) => item.premium > 0)
          ? charts && <charts.Premium series={policies.written_premium_series} />
          : <p className="py-12 text-center text-sm text-cui-muted">No written premium recorded in this period.</p>}</CardBody>
      </Card>}
      {(tasks || taskError) && <Card>
        <CardHeader actions={tasks ? <Link href="/tasks" className="text-xs font-semibold text-cui-primary hover:underline">View tasks</Link> : undefined}>Task timing</CardHeader>
        <CardBody>{taskError ? <p role="alert" className="py-12 text-center text-sm text-cui-danger">{taskError}{' '}
          <button type="button" className="underline" onClick={() => setTaskRevision((value) => value + 1)}>Retry task chart</button></p>
          : tasks && tasks.on_time + tasks.overdue + tasks.open + tasks.unclassified > 0 ? charts && <charts.TaskTimeliness metrics={tasks} />
          : <p className="py-12 text-center text-sm text-cui-muted">No tasks yet.</p>}</CardBody>
      </Card>}
    </div>}
    <DailyRadar onReady={markReady} />
    {policies && <Card>
      <CardHeader actions={<Link href="/renewals" className="crm-button">View renewals</Link>}>Upcoming Renewals (30 Days)</CardHeader>
      <CardBody className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-busy={renewalsLoading}>
            <thead><tr className="border-b border-cui-border bg-cui-light text-xs uppercase text-cui-muted">{['Insured', 'Carrier', 'Line of business', 'Renewal date', 'Premium', ''].map((label) => <th key={label} className="px-4 py-2 font-semibold">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-cui-border/50">
              {renewalsLoading ? <tr><td colSpan={6} className="px-4 py-6">
                <span role="status" className="sr-only">Loading renewals</span>
                <div aria-hidden="true" className="h-8 animate-pulse rounded bg-cui-light" />
              </td></tr> : renewals?.length ? renewals.map((renewal) => <tr key={renewal.id} className="hover:bg-cui-light/60">
                <td className="px-4 py-3 font-medium text-cui-text">{renewal.insured_name}</td>
                <td className="px-4 py-3 text-cui-muted"><CarrierPortalLink carrier={renewal.carrier} line={renewal.line_of_business} /></td>
                <td className="px-4 py-3 text-cui-muted">{renewal.line_of_business}</td>
                <td className="px-4 py-3 text-cui-muted">{renewalDate(renewal.renewal_date ?? renewal.expiration_date)}</td>
                <td className="px-4 py-3 font-medium text-cui-text">{renewal.premium === null ? '--' : currency(Number(renewal.premium))}</td>
                <td className="px-4 py-3 text-right"><Link href="/renewals" className="crm-button">Review</Link></td>
              </tr>) : <tr><td colSpan={6} className="p-6 text-center text-sm text-cui-muted">
                {renewalsError || renewals === null ? 'Renewal data unavailable.' : 'No renewals due in the next 30 days.'}
              </td></tr>}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>}
    <AgencyTools />
    <CarrierQuickLaunch />
  </div></SectionLayout>;
}
