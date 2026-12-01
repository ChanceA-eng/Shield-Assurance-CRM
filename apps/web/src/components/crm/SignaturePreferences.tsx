'use client';

import { useEffect, useState } from 'react';
import type { SignaturePreferences as Preferences } from '../../lib/shared-signature';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import EmailDesignPreview from './EmailDesignPreview';

interface Data {
  sharedAvailable: boolean;
  preferences: Preferences;
  fallbackName: string;
  fallbackRole: string;
  signatureError?: string;
}

export default function SignaturePreferences(): JSX.Element {
  const [data, setData] = useState<Data | null>(null);
  const [baseline, setBaseline] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  useUnsavedChanges(Boolean(data && JSON.stringify(data.preferences) !== baseline));
  useEffect(() => {
    let active = true;
    void workspaceFetch<Data>('/api/account/signature-settings').then((result) => {
      if (active) { setData(result); setBaseline(JSON.stringify(result.preferences)); setError(''); }
    }).catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Signature settings could not load.'); });
    return () => { active = false; };
  }, []);
  const update = (patch: Partial<Preferences>): void => {
    setData((value) => value ? { ...value, preferences: { ...value.preferences, ...patch } } : value);
    setNotice('');
  };
  return <Card><CardHeader actions={<button type="button" className="crm-button crm-button-primary" disabled={!data || busy}
    onClick={() => {
      if (!data) return;
      setBusy(true); setError(''); setNotice('');
      void workspaceFetch('/api/account/signature-settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data.preferences) }).then(() => {
        setData({ ...data, signatureError: undefined }); setBaseline(JSON.stringify(data.preferences)); setNotice('Signature settings saved.'); setVersion((value) => value + 1);
      }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Signature settings could not save.'))
        .finally(() => setBusy(false));
    }}>{busy ? 'Saving...' : 'Save signature settings'}</button>}>Sending signature</CardHeader><CardBody>
    {error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error}</p> : null}
    {data?.signatureError ? <p role="alert" className="mb-3 text-sm text-cui-danger">{data.signatureError}</p> : null}
    {notice ? <p role="status" className="mb-3 text-sm text-cui-success">{notice}</p> : null}
    {data ? <div className="grid gap-4 lg:grid-cols-2">
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-xs font-semibold">Signature
          <select className="crm-input mt-1" value={data.preferences.use_personal ? 'personal' : 'agency'}
            onChange={(event) => update({ use_personal: event.target.value === 'personal' })}>
            <option value="agency">{data.sharedAvailable ? 'Agency signature' : 'Default sender signature'}</option>
            <option value="personal">My personal signature</option>
          </select>
        </label>
        <label className="block text-xs font-semibold">Name<input className="crm-input mt-1" maxLength={120}
          placeholder={data.fallbackName}
          value={data.preferences.display_name} onChange={(event) => update({ display_name: event.target.value })} /></label>
        <label className="block text-xs font-semibold">Role<input className="crm-input mt-1" maxLength={120}
          placeholder={data.fallbackRole}
          value={data.preferences.job_title} onChange={(event) => update({ job_title: event.target.value })} /></label>
      </fieldset>
      <EmailDesignPreview key={version} body="Your message" includeSignature />
    </div> : null}
  </CardBody></Card>;
}
