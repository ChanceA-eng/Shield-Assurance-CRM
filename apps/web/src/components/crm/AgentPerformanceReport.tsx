'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { AgentPerformance, PerformanceMember } from '../../lib/agent-performance';
import { workspaceFetch } from '../../lib/workspace-fetch';

type Range = 'mtd' | 'ytd' | 'qtd' | '12m';
interface Credit { seller_user_id: string | null; bound_on: string; written_premium: number; revision: number }
interface PolicyChoice {
  id: string; insured_name: string; carrier: string; policy_number: string | null; premium: number; effective_date: string;
  policy_sales_credits: Credit | Credit[] | null;
}
interface PolicyList { members: PerformanceMember[]; policies: PolicyChoice[]; hasMore: boolean }
interface Report { filters: { start: string; end: string }; members: PerformanceMember[]; rows: AgentPerformance[] }
const money = (value: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
const rate = (row: AgentPerformance): string => row.timed ? `${Math.round(100 * (row.onTime ?? 0) / row.timed)}%` : '—';
const creditOf = (policy: PolicyChoice): Credit | null => Array.isArray(policy.policy_sales_credits)
  ? policy.policy_sales_credits[0] ?? null : policy.policy_sales_credits;

export default function AgentPerformanceReport({ range, carrier, onAccessChange }: { range: Range; carrier: string; onAccessChange: (allowed: boolean) => void }): JSX.Element | null {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [agent, setAgent] = useState('all');
  const [view, setView] = useState<'leaderboard' | 'distribution'>('leaderboard');
  const [selected, setSelected] = useState<string | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [choices, setChoices] = useState<PolicyList | null>(null);
  const [policiesLoading, setPoliciesLoading] = useState(false);
  const [policyRetry, setPolicyRetry] = useState(0);
  const [policy, setPolicy] = useState<PolicyChoice | null>(null);
  const [seller, setSeller] = useState('');
  const [boundOn, setBoundOn] = useState('');
  const [premium, setPremium] = useState('');
  const [busy, setBusy] = useState(false);
  const policyRequest = useRef(0);
  const params = new URLSearchParams({ range, carrier, agent });
  const url = `/api/reports/agent-performance?${params}`;

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setReport(null); setSelected(undefined);
    void fetch(url, { cache: 'no-store' }).then(async (response) => {
      if (response.status === 403) { if (active) { setForbidden(true); onAccessChange(false); } return; }
      const body: Report & { message?: string } = await response.json();
      if (!response.ok) throw new Error(body.message || 'Agent performance could not be loaded.');
      if (active) { setReport(body); setForbidden(false); onAccessChange(true); }
    }).catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Agent performance could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url, revision, onAccessChange]);

  useEffect(() => {
    if (!editing) return;
    const current = ++policyRequest.current;
    setError(''); setChoices(null); setPolicy(null); setPoliciesLoading(true);
    const load = async (): Promise<void> => {
      try {
      const filters = new URLSearchParams({ range, carrier, section: 'policies', search: query, page: String(page) });
        const result = await workspaceFetch<PolicyList>(`/api/reports/agent-performance?${filters}`);
        if (policyRequest.current === current) setChoices(result);
      } catch (failure) {
        if (policyRequest.current === current) setError(failure instanceof Error ? failure.message : 'Policies could not be loaded.');
      } finally {
        if (policyRequest.current === current) setPoliciesLoading(false);
      }
    };
    void load();
    return () => { policyRequest.current++; };
  }, [editing, range, carrier, query, page, revision, policyRetry]);

  const selectPolicy = (item: PolicyChoice): void => {
    const credit = creditOf(item);
    setPolicy(item); setSeller(credit?.seller_user_id ?? ''); setBoundOn(credit?.bound_on ?? '');
    setPremium(String(credit?.written_premium ?? item.premium));
  };
  const save = async (): Promise<void> => {
    if (!policy) return;
    setBusy(true); setError('');
    try {
      await workspaceFetch('/api/reports/agent-performance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ policyId: policy.id, sellerId: seller || null, boundOn, premium: Number(premium), revision: creditOf(policy)?.revision ?? 0 }),
      });
      setPolicy(null); setRevision((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Sales credit could not be saved.');
    } finally { setBusy(false); }
  };

  if (forbidden) return null;
  const rows = report?.rows.filter((row) => row.active || row.policies.length || (row.timed ?? 0) > 0 || (row.untimed ?? 0) > 0) ?? [];
  const selectedRow = rows.find((row) => row.id === selected);
  const total = rows.reduce((sum, row) => sum + row.premium, 0);
  const teamOnTime = rows.reduce((sum, row) => sum + (row.onTime ?? 0), 0);
  const teamTimed = rows.reduce((sum, row) => sum + (row.timed ?? 0), 0);
  const cancelled = rows.flatMap((row) => row.policies).filter((credit) => ['cancelled', 'canceled'].includes(credit.policies.status.toLowerCase()));
  return <section id="agent-performance" aria-label="Team / Agent Performance" className="rounded-2xl border border-cui-border bg-white p-4 shadow-card">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Team / Agent Performance</h3>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Performance agent" className="crm-input w-auto" value={agent} onChange={(event) => setAgent(event.target.value)}>
          <option value="all">All agents</option><option value="unassigned">Unassigned</option>
          {report?.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.team_name?.trim() || member.email || 'Unnamed agent'}{member.active ? '' : ' (inactive)'}</option>)}
        </select>
        <div className="crm-tabs" role="group" aria-label="Performance view">
          <button type="button" className="crm-tab" aria-pressed={view === 'leaderboard'} onClick={() => setView('leaderboard')}>Leaderboard</button>
          <button type="button" className="crm-tab" aria-pressed={view === 'distribution'} onClick={() => setView('distribution')}>Distribution</button>
        </div>
        <button type="button" className="crm-button" onClick={() => { setEditing((value) => !value); setPolicy(null); }}>Record sales credit</button>
        <a className="crm-button" href={`${url}&format=csv`}>Export CSV</a>
        <a className="crm-button" href={`${url}&format=policies-csv`}>Export policies CSV</a>
      </div>
    </div>
    <p className="mt-1 text-xs text-cui-muted">Recorded bind-date sales; policies without recorded sales credit are not included. Task rates use timed tasks completed in the period across all carriers. Premium is not net of cancellations or adjustments.</p>
    {error ? <p role="alert" className="mt-2 text-sm text-cui-danger">{error}</p> : null}
    {loading ? <p role="status" className="mt-3 text-sm">Loading performance...</p> : null}
    {!loading && report ? <>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span>Recorded premium: <strong>{money(total)}</strong></span>
        <span>Bound policies: <strong>{rows.reduce((sum, row) => sum + row.policies.length, 0)}</strong></span>
        <span>{agent === 'all' ? 'Team' : 'Selected'} on-time: <strong>{teamTimed ? `${Math.round(100 * teamOnTime / teamTimed)}%` : '—'}</strong></span>
        <span>Currently cancelled: <strong>{cancelled.length}</strong></span>
      </div>
      {view === 'leaderboard' ? <div role="region" aria-label="Agent performance; scroll horizontally for more details" tabIndex={0} className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[35rem] text-left text-sm">
          <thead><tr className="border-b border-cui-border text-xs text-cui-muted"><th className="p-2">Rank</th><th className="p-2">Agent</th><th className="p-2">Bound policies</th><th className="p-2">Written premium</th><th className="p-2">On-time tasks</th></tr></thead>
          <tbody>{rows.filter((row) => row.id !== null).map((row) => <tr key={row.id} className="border-b border-cui-border">
            <td className="p-2">{row.rank ?? '—'}</td>
            <td className="p-2"><button type="button" className="font-semibold text-cui-primary-strong hover:underline" onClick={() => setSelected(row.id)}>{row.name}{!row.active ? ' (inactive)' : ''}</button></td>
            <td className="p-2">{row.policies.length}</td><td className="p-2">{money(row.premium)}</td><td className="p-2">{rate(row)}{row.timed ? ` (${row.onTime}/${row.timed})` : ''}</td>
          </tr>)}
          {rows.filter((row) => row.id === null).map((row) => <tr key="unassigned" className="border-b border-cui-border"><td className="p-2">—</td>
            <td className="p-2"><button type="button" className="font-semibold text-cui-primary-strong hover:underline" onClick={() => setSelected(null)}>Unassigned</button></td>
            <td className="p-2">{row.policies.length}</td><td className="p-2">{money(row.premium)}</td><td className="p-2">—</td></tr>)}</tbody>
        </table>
      </div> : <div className="mt-3 space-y-3"><h4 className="text-sm font-semibold">Recorded premium distribution</h4>{rows.map((row) => <div key={row.id ?? 'unassigned'} className="text-sm">
        <div className="flex justify-between gap-2"><button type="button" className="text-cui-primary-strong hover:underline" onClick={() => setSelected(row.id)}>{row.name}</button><span>{money(row.premium)}</span></div>
        <div className="mt-1 h-3 rounded bg-cui-light"><div className="h-full rounded bg-cui-primary" style={{ width: `${total ? 100 * row.premium / total : 0}%` }} /></div>
      </div>)}</div>}
      {selectedRow ? <div className="mt-4 rounded border border-cui-border p-3">
        <div className="flex justify-between gap-2"><h4 className="font-semibold">{selectedRow.name} · Production drilldown</h4><button type="button" className="crm-button" onClick={() => setSelected(undefined)}>Close</button></div>
        <p className="mt-1 text-xs text-cui-muted">Completed tasks: {selectedRow.timed === null ? 'Unavailable' : `${selectedRow.onTime} on time / ${selectedRow.timed} timed; ${selectedRow.untimed} without timing data`}</p>
        <ul className="mt-2 space-y-2 text-sm">{selectedRow.policies.map((credit) => <li key={credit.policy_id}>
          {credit.policies.client_id ? <Link className="text-cui-primary-strong hover:underline" href={`/clients/${credit.policies.client_id}?context_type=policy&context_id=${credit.policy_id}`}>{credit.policies.insured_name}</Link> : credit.policies.insured_name}
          {' · '}{credit.policies.carrier} · {money(credit.written_premium)} · {credit.bound_on} · {credit.policies.status}
        </li>)}</ul>
        {!selectedRow.policies.length ? <p className="mt-2 text-sm text-cui-muted">No recorded sales in this period.</p> : null}
      </div> : null}
    </> : null}
    {editing ? <div className="mt-4 space-y-3 rounded border border-cui-border p-3">
      <h4 className="font-semibold">Record or correct sales credit</h4>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setPage(0); setQuery(search.trim()); }}>
        <input aria-label="Find policy by insured" className="crm-input w-auto" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Insured name" />
        <button type="submit" className="crm-button">Search policies</button>
      </form>
      {choices ? <><div className="max-h-48 overflow-auto">{choices.policies.map((item) => <button key={item.id} type="button" className="block w-full border-b border-cui-border p-2 text-left text-sm hover:bg-cui-light" onClick={() => selectPolicy(item)}>
        {item.insured_name} · {item.carrier}{item.policy_number ? ` · ${item.policy_number}` : ''} · effective {item.effective_date}{creditOf(item) ? ' · credit recorded' : ' · no credit recorded'}
      </button>)}</div>{!choices.policies.length ? <p className="text-sm text-cui-muted">No matching policies.</p> : null}
        <div className="flex gap-2"><button type="button" className="crm-button" disabled={!page} onClick={() => setPage((value) => value - 1)}>Previous policies</button>
        <button type="button" className="crm-button" disabled={!choices.hasMore} onClick={() => setPage((value) => value + 1)}>Next policies</button></div></>
        : policiesLoading ? <p role="status" className="text-sm">Loading policies...</p> : <button type="button" className="crm-button" onClick={() => setPolicyRetry((value) => value + 1)}>Retry policies</button>}
      {policy ? <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <p className="basis-full font-semibold">{policy.insured_name} · {policy.carrier}</p>
        <label className="text-xs">Selling agent<select className="crm-input" value={seller} onChange={(event) => setSeller(event.target.value)}><option value="">Unassigned</option>
          {choices?.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.team_name?.trim() || member.email || 'Unnamed agent'}{member.active ? '' : ' (inactive)'}</option>)}</select></label>
        <label className="text-xs">Bind date<input required type="date" className="crm-input" value={boundOn} onChange={(event) => setBoundOn(event.target.value)} /></label>
        <label className="text-xs">Written premium<input required type="number" min="0" max="9999999999.99" step="0.01" className="crm-input" value={premium} onChange={(event) => setPremium(event.target.value)} /></label>
        <button type="submit" className="crm-button-primary" disabled={busy}>{busy ? 'Saving...' : 'Save credit'}</button>
      </form> : null}
    </div> : null}
  </section>;
}
