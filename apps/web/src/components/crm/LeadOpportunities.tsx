'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { LeadDisposition, LeadOpportunity, LeadSuggestion } from '../../lib/lead-opportunities';
import { groupLeadOpportunities } from '../../lib/lead-opportunity-groups';
import type { OwnerScope } from '../../lib/record-owners';
import { workspaceFetch } from '../../lib/workspace-fetch';

interface Result { items: LeadOpportunity[]; page: number; total: number; total_groups: number; linked_account_assets_limited: boolean; decision_warning: string | null; shared_warning?: string | null }

export default function LeadOpportunities({ owner, audience, refreshToken, onOpen }: {
  owner: OwnerScope; audience: 'all' | 'leads' | 'prospects'; refreshToken: number; onOpen: (id: string) => void;
}): JSX.Element {
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [includeClosed, setIncludeClosed] = useState(false);
  useEffect(() => { setPage(0); }, [owner, audience]);
  useEffect(() => {
    let active = true;
    setResult(null); setError('');
    const params = new URLSearchParams({ owner, audience, page: String(page), include_closed: String(includeClosed) });
    void workspaceFetch<Result>(`/api/leads/opportunities?${params}`)
      .then((data) => { if (active) setResult(data); })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Lead opportunities could not be loaded.'); });
    return () => { active = false; };
  }, [owner, audience, page, retry, refreshToken, includeClosed]);
  return <section aria-label="Lead opportunities" className="mt-4 rounded-lg border border-cui-border bg-white shadow-sm">
    <div className="flex items-center justify-between gap-2 border-b border-cui-light bg-cui-light px-4 py-2.5">
      <h2 className="text-sm font-bold">Lead opportunities</h2>
      <div className="flex items-center gap-3 text-xs text-cui-muted">
        <label><input type="checkbox" checked={includeClosed} onChange={(event) => { setIncludeClosed(event.target.checked); setPage(0); }} /> Show closed</label>
        {result ? <span>{result.total} {result.total === 1 ? 'lead' : 'leads'}</span> : null}
      </div>
    </div>
    {result?.decision_warning ? <p role="status" className="px-4 pt-3 text-xs text-cui-warning">{result.decision_warning}</p> : null}
    {result?.shared_warning ? <p role="status" className="px-4 pt-3 text-xs text-cui-warning">{result.shared_warning}</p> : null}
    {result?.linked_account_assets_limited ? <p className="px-4 pt-3 text-xs text-cui-muted">Some linked account assets require account access.</p> : null}
    {error ? <p role="alert" className="p-4 text-sm text-cui-danger">{error}{' '}
      <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button></p>
      : !result ? <p role="status" className="p-4 text-sm text-cui-muted">Loading lead opportunities...</p>
        : !result.items.length ? <p className="p-4 text-sm text-cui-muted">No recorded coverage opportunities on this page.</p>
          : <ul className="divide-y divide-cui-light">{groupLeadOpportunities(result.items).map((group) => <li key={group[0].accessible_account ? `account:${group[0].accessible_account.id}` : `lead:${group[0].lead_id}`} className="px-4 py-3">
            {group[0].accessible_account ? <p className="mb-2 text-xs text-cui-muted">
              Linked account: <Link className="font-semibold text-cui-primary-strong underline" href={`/clients/${encodeURIComponent(group[0].accessible_account.id)}`}>
                {group[0].accessible_account.name || 'Open account'}
              </Link>{group.length > 1 ? ` · ${group.length} leads` : ''}
            </p> : null}
            {group.map((item) => <div key={item.lead_id} className="min-w-0 py-1">
              <button type="button" onClick={() => onOpen(item.lead_id)} className="max-w-full break-words text-left text-sm font-semibold text-cui-primary-strong hover:underline">{item.lead_name}</button>
              <p className="text-xs text-cui-muted">{item.priority.reason}{item.linked_account && !item.accessible_account ? ' · Linked account' : ''}</p>
              {item.suggestions.map((suggestion) => <div key={suggestion.type} className="mt-2 break-words text-xs">
                <p><span className="font-semibold">{suggestion.title}:</span> {suggestion.evidence} {suggestion.next_step}</p>
                {suggestion.decision ? <p className="mt-1 text-cui-muted">Status: {suggestion.decision.disposition.replaceAll('_', ' ')}
                  {suggestion.decision.notes ? ` · ${suggestion.decision.notes}` : ''}</p> : null}
                {suggestion.shared?.conflict ? <p role="status" className="mt-1 text-cui-warning">Linked decision changed. Review again.</p> : null}
                {item.can_edit_decisions && !result.decision_warning ? <DecisionEditor leadId={item.lead_id} suggestion={suggestion}
                  onSaved={() => setRetry((value) => value + 1)} /> : null}
              </div>)}
            </div>)}
          </li>)}</ul>}
    {result && (result.page > 0 || result.total_groups > 25) ? <div className="flex gap-4 border-t border-cui-light px-4 py-2 text-xs">
      <button type="button" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button type="button" disabled={(page + 1) * 25 >= result.total_groups} onClick={() => setPage((value) => value + 1)}>Next</button>
    </div> : null}
  </section>;
}

function DecisionEditor({ leadId, suggestion, onSaved }: { leadId: string; suggestion: LeadSuggestion; onSaved: () => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [disposition, setDisposition] = useState<LeadDisposition>(suggestion.decision?.disposition ?? 'reviewed');
  const [notes, setNotes] = useState(suggestion.decision?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const shared = suggestion.shared?.canEdit ? suggestion.shared : null;
  return <div className="mt-1">
    {!open ? <button type="button" aria-label={`Record decision: ${suggestion.title}`} className="font-semibold text-cui-primary-strong underline" onClick={() => setOpen(true)}>
      Record decision
    </button> : <form className="mt-2 grid max-w-md gap-2 rounded border border-cui-border p-2" onSubmit={(event) => {
      event.preventDefault(); setSaving(true); setError('');
      const body = shared ? { lead_id: leadId, account_id: shared.match.accountId, lead_type: shared.match.leadType,
        lead_evidence: shared.match.leadEvidence, account_evidence: shared.match.accountEvidence,
        lead_revision: shared.leadRevision, account_revision: shared.accountRevision, revision: shared.revision, disposition, notes }
        : { lead_id: leadId, suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
          revision: suggestion.decision_revision, disposition, notes };
      void workspaceFetch(shared ? '/api/leads/opportunities/shared-decisions' : '/api/leads/opportunities/decisions',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(onSaved).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Decision could not be saved.'))
        .finally(() => setSaving(false));
    }}>
      <label>Decision
        <select className="crm-input mt-1" value={disposition} onChange={(event) => {
          const value = event.target.value;
          if (value === 'reviewed' || value === 'qualified' || value === 'outside_coverage' || value === 'not_suitable' || value === 'follow_up') setDisposition(value);
        }}><option value="reviewed">Reviewed</option><option value="qualified">Qualified</option><option value="outside_coverage">Covered elsewhere</option>
          <option value="not_suitable">Not suitable</option><option value="follow_up">Follow up</option></select>
      </label>
      <label>Notes <textarea className="crm-input mt-1" maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      {error ? <p role="alert" className="text-cui-danger">{error}</p> : null}
      <div className="flex gap-2"><button type="submit" className="crm-button-primary" disabled={saving}>Save decision</button>
        <button type="button" className="crm-button" disabled={saving} onClick={() => setOpen(false)}>Cancel</button></div>
    </form>}
  </div>;
}
