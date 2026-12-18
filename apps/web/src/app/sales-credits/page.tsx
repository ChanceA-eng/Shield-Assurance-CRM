'use client';

import { useEffect, useRef, useState } from 'react';
import SectionLayout from '../../components/crm/SectionLayout';
import { workspaceFetch } from '../../lib/workspace-fetch';

type Status = 'pending' | 'approved' | 'declined';
type Member = { user_id: string; team_name: string | null; email: string | null; active: boolean };
type RequestRow = { id: string; submitted_by: string; insured_name: string; policy_number: string; carrier: string;
  bound_on: string; written_premium: number; status: Status; decline_reason: string | null; seller_user_id: string | null };
type Credit = { seller_user_id: string | null; bound_on: string; written_premium: number; revision: number };
type Policy = { id: string; insured_name: string; policy_number: string | null; carrier: string; policy_sales_credits: Credit | Credit[] | null };
type List = { reviewer: boolean; actor: string; members: Member[]; rows: RequestRow[]; more: boolean };
const endpoint = '/api/sales-credit-requests';
const name = (member?: Member): string => member?.team_name?.trim() || member?.email || 'Unknown agent';
const money = (value: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
const creditOf = (policy: Policy): Credit | null => Array.isArray(policy.policy_sales_credits)
  ? policy.policy_sales_credits[0] ?? null : policy.policy_sales_credits;

function Review({ row, members, onDone }: { row: RequestRow; members: Member[]; onDone: () => void }): JSX.Element {
  const [search, setSearch] = useState(row.policy_number);
  const [searchPage, setSearchPage] = useState(0);
  const [results, setResults] = useState<{ policies: Policy[]; more: boolean } | null>(null);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [seller, setSeller] = useState(row.submitted_by);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const find = async (page: number): Promise<void> => {
    setBusy(true); setError(''); setPolicy(null); setResults(null);
    try {
      const filters = new URLSearchParams({ section: 'policies', search: search.trim(), page: String(page) });
      setResults(await workspaceFetch<{ policies: Policy[]; more: boolean }>(`${endpoint}?${filters}`));
      setSearchPage(page);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Policy search failed.'); }
    finally { setBusy(false); }
  };
  const decide = async (outcome: 'approved' | 'declined'): Promise<void> => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await workspaceFetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, outcome, policy: policy?.id, seller, revision: policy ? creditOf(policy)?.revision ?? 0 : undefined, reason }) });
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The decision could not be saved.');
    } finally { setBusy(false); }
  };
  const existing = policy ? creditOf(policy) : null;
  return <div className="mt-3 space-y-3 rounded border border-cui-border p-3">
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void find(0); }}>
      <label className="text-sm">Policy number<input className="crm-input block" value={search} required maxLength={100}
        onChange={(event) => setSearch(event.target.value)} /></label>
      <button className="crm-button" disabled={busy}>Find policy</button>
    </form>
    {results ? <div className="space-y-2">
      {results.policies.length ? <ul className="max-h-48 overflow-auto">{results.policies.map((item) => <li key={item.id}>
        <button type="button" className="block w-full border-b border-cui-border p-2 text-left text-sm hover:bg-cui-light"
          onClick={() => setPolicy(item)}>{item.insured_name} · {item.carrier} · {item.policy_number}</button>
      </li>)}</ul> : <p className="text-sm">No matching policies.</p>}
      <div className="flex gap-2"><button type="button" className="crm-button" disabled={!searchPage || busy} onClick={() => void find(searchPage - 1)}>Previous</button>
        <button type="button" className="crm-button" disabled={!results.more || busy} onClick={() => void find(searchPage + 1)}>Next</button></div>
    </div> : null}
    {policy ? <div className="space-y-2 text-sm">
      <p>Selected: <strong>{policy.insured_name} · {policy.carrier} · {policy.policy_number}</strong></p>
      {existing ? <p className="text-cui-danger">Existing credit: {name(members.find((member) => member.user_id === existing.seller_user_id))} · {money(Number(existing.written_premium))} · {existing.bound_on}. Approval replaces it.</p> : null}
      <label className="block">Selling agent<select className="crm-input block" value={seller} onChange={(event) => setSeller(event.target.value)}>
        {members.map((member) => <option key={member.user_id} value={member.user_id}>{name(member)}{member.active ? '' : ' (inactive)'}</option>)}
      </select></label>
      <button type="button" className="crm-button-primary" disabled={busy || !seller} onClick={() => void decide('approved')}>Approve credit</button>
    </div> : null}
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void decide('declined'); }}>
      <label className="text-sm">Reason for decline<input className="crm-input block" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required /></label>
      <button className="crm-button" disabled={busy}>Decline</button>
    </form>
    {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
  </div>;
}

export default function SalesCreditsPage(): JSX.Element {
  const [status, setStatus] = useState<Status>('pending');
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const requestId = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setList(null); setError('');
    void workspaceFetch<List>(`${endpoint}?status=${status}&page=${page}`, { signal: controller.signal }).then(setList)
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Requests could not be loaded.'); });
    return () => controller.abort();
  }, [status, page, reload]);
  const refresh = (): void => { setSelected(null); setReload((value) => value + 1); };
  return <SectionLayout title="Sales credits">
    <section className="rounded-xl border border-cui-border bg-cui-panel p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Sales credits</h2>
        <button type="button" className="crm-button-primary" onClick={() => setFormOpen((value) => !value)}>{formOpen ? 'Close' : 'Report a sale'}</button>
      </div>
      {formOpen ? <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        requestId.current ??= crypto.randomUUID();
        setBusy(true); setError(''); setSuccess('');
        try {
          await workspaceFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: requestId.current, insured: data.get('insured'), number: data.get('number'),
              carrier: data.get('carrier'), boundOn: data.get('boundOn'), premium: Number(data.get('premium')) }) });
          requestId.current = null; form.reset(); setFormOpen(false); setStatus('pending'); setPage(0);
          setSuccess('Sale sent for approval.'); refresh();
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'The sale could not be submitted.'); }
        finally { setBusy(false); }
      }}>
        <label className="text-sm">Insured<input name="insured" required maxLength={200} className="crm-input block w-full" /></label>
        <label className="text-sm">Policy number<input name="number" required maxLength={100} className="crm-input block w-full" /></label>
        <label className="text-sm">Carrier<input name="carrier" required maxLength={200} className="crm-input block w-full" /></label>
        <label className="text-sm">Bind date<input name="boundOn" type="date" required className="crm-input block w-full" /></label>
        <label className="text-sm">Written premium<input name="premium" type="number" min="0" max="9999999999.99" step="0.01" required className="crm-input block w-full" /></label>
        <div className="flex items-end"><button className="crm-button-primary" disabled={busy}>{busy ? 'Sending...' : 'Send for approval'}</button></div>
      </form> : null}
      {success ? <p role="status" className="mt-3 text-sm">{success}</p> : null}
      {error ? <p role="alert" className="mt-3 text-sm text-cui-danger">{error}</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">{list?.reviewer ? 'Review sales' : 'My submissions'}</h3>
        {(['pending', 'approved', 'declined'] as const).map((value) => <button key={value} type="button" className="crm-button capitalize"
          aria-pressed={status === value} onClick={() => { setStatus(value); setPage(0); setSelected(null); }}>{value}</button>)}
        <button type="button" className="crm-button" onClick={refresh}>Refresh</button>
      </div>
      {!list && !error ? <p role="status" className="mt-3 text-sm">Loading...</p> : null}
      {list?.rows.length === 0 ? <p className="mt-3 text-sm text-cui-muted">No {status} sales.</p> : null}
      <ul className="mt-2 divide-y divide-cui-border">{list?.rows.map((row) => <li key={row.id} className="py-3 text-sm">
        <p className="font-semibold">{row.insured_name} · {row.carrier} · {row.policy_number}</p>
        <p>{list.reviewer ? `${name(list.members.find((member) => member.user_id === row.submitted_by))} · ` : ''}{row.bound_on} · {money(Number(row.written_premium))}</p>
        {row.status === 'approved' ? <p>Approved for {list.reviewer ? name(list.members.find((member) => member.user_id === row.seller_user_id))
          : row.seller_user_id === list.actor ? 'you' : 'another agent'}</p> : null}
        {row.decline_reason ? <p className="mt-1">Reason: {row.decline_reason}</p> : null}
        {list.reviewer && row.status === 'pending' ? <button type="button" className="crm-button mt-2"
          onClick={() => setSelected(selected === row.id ? null : row.id)}>{selected === row.id ? 'Close review' : 'Review'}</button> : null}
        {selected === row.id ? <Review row={row} members={list.members} onDone={() => { setSuccess('Decision saved.'); refresh(); }} /> : null}
      </li>)}</ul>
      {list && (page > 0 || list.more) ? <nav className="mt-3 flex gap-2" aria-label="Sales credit pages">
        <button type="button" className="crm-button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1}</span><button type="button" className="crm-button" disabled={!list.more} onClick={() => setPage(page + 1)}>Next</button>
      </nav> : null}
    </section>
  </SectionLayout>;
}
