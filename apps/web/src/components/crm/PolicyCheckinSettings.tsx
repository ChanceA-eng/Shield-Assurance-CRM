'use client';

import { useCallback, useEffect, useState } from 'react';
import { validatePolicyCheckinSettings, type PolicyCheckinSettings } from '../../lib/policy-checkin-settings';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { useStaffAccess } from '../../context/StaffWorkspaceContext';
import Link from 'next/link';
import type { Route } from 'next';

interface ReviewPolicy {
  id: string; account_id: string | null; account_name: string | null;
  policy_number: string | null; carrier: string | null; issues: string[];
}

export default function PolicyCheckinSettings(): JSX.Element {
  const access = useStaffAccess();
  const canManage = access.mode === 'legacy' || access.grants['automation.manage'] === 'agency';
  const canReview = access.mode === 'legacy' || (access.grants['policies.view'] === 'agency' && access.grants['accounts.view'] === 'agency');
  const [configuration, setConfiguration] = useState<PolicyCheckinSettings | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [review, setReview] = useState<ReviewPolicy[] | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  useUnsavedChanges(dirty);
  const load = useCallback(async () => {
    const result = await workspaceFetch<{ revision: number; configuration: PolicyCheckinSettings }>('/api/settings/policy-checkins');
    setConfiguration(validatePolicyCheckinSettings(result.configuration));
    setRevision(result.revision);
    setDirty(false);
    setError('');
  }, []);
  useEffect(() => { void load().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Check-in settings could not load.')); }, [load]);
  const change = (line: 'personal' | 'commercial', index: number, value: { days_before: number } | { purpose: string }): void => {
    setConfiguration((current) => current ? { ...current, [line]: current[line].map((item, position) =>
      position === index ? { ...item, ...value } : item) } : current);
    setDirty(true); setNotice('');
  };
  const save = async (): Promise<void> => {
    if (!configuration || revision === null) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const validated = validatePolicyCheckinSettings(configuration);
      const saved = await workspaceFetch<{ revision: number }>('/api/settings/policy-checkins', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, configuration: validated }),
      });
      setConfiguration(validated); setRevision(saved.revision); setDirty(false); setNotice('Check-in settings saved.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Check-in settings could not save.'); }
    finally { setBusy(false); }
  };
  const loadReview = async (): Promise<void> => {
    setReviewBusy(true); setReviewError('');
    try {
      const result = await workspaceFetch<{ policies: ReviewPolicy[] }>('/api/settings/policy-checkins?review=true');
      setReview(result.policies);
    } catch (failure) { setReviewError(failure instanceof Error ? failure.message : 'Policies could not be reviewed.'); }
    finally { setReviewBusy(false); }
  };
  return <Card><CardHeader>Policy check-ins</CardHeader><CardBody>
    {!configuration ? error ? <div><p role="alert" className="text-sm text-cui-danger">{error}</p>
      <button type="button" className="text-sm font-semibold text-cui-primary underline"
        onClick={() => void load().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Check-in settings could not load.'))}>Retry</button>
    </div> : <p className="text-sm text-cui-muted">Loading...</p> :
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy || !canManage} className="space-y-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={configuration.enabled}
            onChange={(event) => { setConfiguration({ ...configuration, enabled: event.target.checked }); setDirty(true); setNotice(''); }} />
            Create check-in tasks</label>
          {(['personal', 'commercial'] as const).map((line) => <fieldset key={line} className="space-y-2">
            <legend className="mb-2 text-sm font-semibold capitalize">{line}</legend>
            {configuration[line].map((item, index) => <div key={item.id} className="grid gap-2 sm:grid-cols-[10rem_1fr]">
              <label className="text-xs font-semibold text-cui-muted">{item.days_before === 'midterm' ? 'Timing' : 'Days before renewal'}
                {item.days_before === 'midterm' ? <span className="crm-input block h-9 pt-2 text-sm">Midterm</span>
                  : <input className="crm-input block h-9" type="number" min={1} max={365} required
                    value={Number.isNaN(item.days_before) ? '' : item.days_before}
                    onChange={(event) => change(line, index, { days_before: event.target.valueAsNumber })} />}
              </label>
              <label className="text-xs font-semibold text-cui-muted">Purpose
                <input className="crm-input block h-9" maxLength={240} required value={item.purpose}
                  onChange={(event) => change(line, index, { purpose: event.target.value })} />
              </label>
            </div>)}
          </fieldset>)}
          {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
          {notice ? <p role="status" className="text-sm text-green-800">{notice}</p> : null}
          {canManage ? <div className="flex justify-end"><button className="crm-button-primary" disabled={!dirty || busy}>
            {busy ? 'Saving...' : 'Save check-ins'}
          </button></div> : null}
        </fieldset>
      </form>}
    {configuration && canReview ? <section className="mt-5 border-t border-cui-border pt-4">
      <button type="button" className="crm-button" disabled={reviewBusy} onClick={() => void loadReview()}>
        {reviewBusy ? 'Checking...' : 'Review policies needing attention'}
      </button>
      {reviewError ? <p role="alert" className="mt-2 text-sm text-cui-danger">{reviewError}</p> : null}
      {review && !review.length ? <p className="mt-2 text-sm text-cui-muted">No policies need attention.</p> : null}
      {review?.length ? <ul className="mt-3 space-y-2">{review.map((policy) => <li key={policy.id} className="rounded border border-cui-border p-3 text-sm">
        <p className="font-semibold">{policy.account_name || 'Unlinked policy'} · {policy.carrier || 'Carrier not recorded'}{policy.policy_number ? ` · ${policy.policy_number}` : ''}</p>
        <p className="text-cui-muted">{policy.issues.join(' · ')}</p>
        <div className="mt-1 flex gap-3">
          {policy.account_id ? <Link className="font-semibold text-cui-primary underline"
            href={`/clients/${policy.account_id}` as Route}>Open account</Link> : null}
          <Link className="font-semibold text-cui-primary underline" href="/policies">Open policies</Link>
        </div>
      </li>)}</ul> : null}
    </section> : null}
  </CardBody></Card>;
}
