'use client';

import { useEffect, useState } from 'react';
import { AGENCY_INFORMATION_FIELDS, type AgencyInformation } from '../../lib/agency-information-fields';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { Card, CardBody, CardHeader } from '../ui/Card';

interface Response { details: AgencyInformation; revision: number }

export default function AgencyInformationSettings(): JSX.Element {
  const [value, setValue] = useState<Response | null>(null);
  const [baseline, setBaseline] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useUnsavedChanges(Boolean(value && JSON.stringify(value.details) !== baseline));
  const load = (): void => {
    setError('');
    void workspaceFetch<Response>('/api/settings/agency-information')
      .then((result) => { setValue(result); setBaseline(JSON.stringify(result.details)); })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Agency information could not be loaded.'));
  };
  useEffect(() => { load(); }, []);
  return <Card><CardHeader>Agency information</CardHeader><CardBody>
    {error ? <p role="alert" className="mb-2 text-sm text-cui-danger">{error} {!value ? <button type="button" className="underline" onClick={load}>Retry</button> : null}</p> : null}
    {notice ? <p role="status" className="mb-2 text-sm text-cui-success">{notice}</p> : null}
    {value ? <form onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError(''); setNotice('');
      void workspaceFetch<Response>('/api/settings/agency-information', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
        .then((result) => { setValue(result); setBaseline(JSON.stringify(result.details)); setNotice('Agency information saved.'); })
        .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Agency information could not be saved.'))
        .finally(() => setBusy(false));
    }}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        {AGENCY_INFORMATION_FIELDS.map(([key, label, max]) => <label key={key} className="text-xs font-semibold">{label}
          {key === 'address' || key === 'websites' ? <textarea className="crm-input mt-1" rows={2} maxLength={max} value={value.details[key]}
            onChange={(event) => { setValue({ ...value, details: { ...value.details, [key]: event.target.value } }); setNotice(''); }} />
            : <input className="crm-input mt-1" type={key === 'email' ? 'email' : 'text'} autoComplete="off" maxLength={max} value={value.details[key]}
              onChange={(event) => { setValue({ ...value, details: { ...value.details, [key]: event.target.value } }); setNotice(''); }} />}
        </label>)}
      </fieldset>
      <p className="mt-2 text-xs text-cui-muted">EIN is restricted to agency administrators and is not available as a signature tag.</p>
      <button className="crm-button crm-button-primary mt-3" disabled={busy}>{busy ? 'Saving...' : 'Save agency information'}</button>
    </form> : !error ? <p role="status" className="text-sm text-cui-muted">Loading...</p> : null}
  </CardBody></Card>;
}
