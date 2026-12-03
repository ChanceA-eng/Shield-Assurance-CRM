'use client';

import { useEffect, useState } from 'react';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { Card, CardBody, CardHeader } from '../ui/Card';

const fields = [['street', 'Street address', 200], ['unit', 'Apartment or unit', 100], ['city', 'City', 100],
  ['region', 'State or region', 100], ['postal_code', 'ZIP or postal code', 30], ['country', 'Country', 100]] as const;
type Address = Record<typeof fields[number][0], string>;
const blank: Address = { street: '', unit: '', city: '', region: '', postal_code: '', country: '' };

export default function HomeAddress(): JSX.Element {
  const [address, setAddress] = useState<Address | null>(null);
  const [baseline, setBaseline] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useUnsavedChanges(Boolean(address && JSON.stringify(address) !== baseline));
  const load = async (): Promise<void> => {
    setError('');
    try {
      const result = await workspaceFetch<{ address: Address | null }>('/api/account/address');
      const value = result.address ?? blank;
      setAddress(value); setBaseline(JSON.stringify(value));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Home address could not load.'); }
  };
  useEffect(() => { void load(); }, []);
  return <Card><CardHeader>Home address</CardHeader><CardBody>
    {error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error} {!address ? <button type="button" className="underline" onClick={() => void load()}>Retry</button> : null}</p> : null}
    {notice ? <p role="status" className="mb-3 text-sm text-cui-success">{notice}</p> : null}
    {address ? <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError(''); setNotice('');
      void workspaceFetch<{ message: string }>('/api/account/address', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(address) })
        .then((result) => { setBaseline(JSON.stringify(address)); setNotice(result.message); })
        .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Home address could not save.'))
        .finally(() => setBusy(false));
    }}>
      <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key, label, max]) => <label key={key} className="text-sm font-semibold">{label}
        <input className="crm-input mt-1" maxLength={max} disabled={busy} value={address[key]} onChange={(event) => { setAddress({ ...address, [key]: event.target.value }); setNotice(''); }} />
      </label>)}</div>
      <button className="crm-button-primary" disabled={busy}>{busy ? 'Saving...' : 'Save home address'}</button>
    </form> : !error ? <p role="status" className="text-sm text-cui-muted">Loading home address...</p> : null}
  </CardBody></Card>;
}
