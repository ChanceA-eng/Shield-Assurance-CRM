'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_EMAIL_DESIGN, emailDesignErrors, type EmailDesign } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { Card, CardBody, CardHeader } from '../ui/Card';
import EmailDesignPreview from './EmailDesignPreview';
import EmailImageUpload from './EmailImageUpload';

const defaults = (brand: string): EmailDesign => ({ ...DEFAULT_EMAIL_DESIGN, brand_name: brand.slice(0, 100), background_color: '#f3f5f7' });

export default function EmailBranding({ initialName }: { initialName: string }): JSX.Element {
  const [design, setDesign] = useState<EmailDesign>(() => defaults(initialName));
  const [baseline, setBaseline] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useUnsavedChanges(Boolean(!loading && JSON.stringify(design) !== baseline));
  const load = async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const result = await workspaceFetch<{ design?: EmailDesign }>('/api/settings/email-branding');
      const value = result.design ?? defaults(initialName);
      setDesign(value); setBaseline(JSON.stringify(value));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Email branding could not load.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [initialName]);
  const update = (patch: Partial<EmailDesign>): void => { setDesign((value) => ({ ...value, ...patch })); setNotice(''); };
  const save = async (remove = false): Promise<void> => {
    if (!remove) {
      const errors = emailDesignErrors(design);
      if (errors.length) { setError(errors.join(' ')); return; }
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await workspaceFetch<{ design: EmailDesign | null; message: string }>('/api/settings/email-branding', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ design: remove ? null : design }),
      });
      const value = result.design ?? defaults(initialName);
      setDesign(value); setBaseline(JSON.stringify(value)); setNotice(result.message);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Email branding could not save.'); }
    finally { setBusy(false); }
  };
  return <Card><CardHeader actions={<div className="flex flex-wrap gap-2">
    <button type="button" className="crm-button" disabled={busy || uploading || !design.image_url} onClick={() => void save(true)}>Remove banner</button>
    <button type="button" className="crm-button crm-button-primary" disabled={busy || uploading || loading || !design.image_url}
      onClick={() => void save()}>{busy ? 'Saving...' : 'Save email banner'}</button>
  </div>}>Email banner</CardHeader><CardBody>
    {error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error}</p> : null}
    {notice ? <p role="status" className="mb-3 text-sm text-cui-success">{notice}</p> : null}
    {loading ? <p className="text-sm text-cui-muted">Loading...</p> : <div className="grid gap-5 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <fieldset disabled={busy || uploading} className="space-y-3">
        <label className="block text-sm font-semibold">Brand name<input className="crm-input mt-1" maxLength={100}
          value={design.brand_name} onChange={(event) => update({ brand_name: event.target.value })} /></label>
        <label className="block text-sm font-semibold">Banner description<input className="crm-input mt-1" maxLength={200}
          value={design.image_alt} onChange={(event) => update({ image_alt: event.target.value })} /></label>
        <label className="block text-sm font-semibold">Banner link<input className="crm-input mt-1" type="url" maxLength={2000}
          placeholder="https://" value={design.image_link_url ?? ''} onChange={(event) => update({ image_link_url: event.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-semibold">Accent<input className="mt-1 h-10 w-full rounded border border-cui-border p-1"
            type="color" value={design.accent_color} onChange={(event) => update({ accent_color: event.target.value })} /></label>
          <label className="block text-sm font-semibold">Background<input className="mt-1 h-10 w-full rounded border border-cui-border p-1"
            type="color" value={design.background_color} onChange={(event) => update({ background_color: event.target.value })} /></label>
        </div>
        {design.image_url ? <div className="space-y-2 rounded border border-cui-border bg-white p-2">
          <img src={design.image_url} alt={design.image_alt || 'Email banner'} className="block h-auto w-full rounded" />
          <button type="button" className="crm-button w-full" onClick={() => update({ image_url: '', image_link_url: '' })}>Change image</button>
        </div> : <EmailImageUpload endpoint="/api/account/signature-image" label="Upload email banner" onUploaded={(url) => update({ image_url: url })} onBusy={setUploading} />}
      </fieldset>
      <div className="min-w-0 rounded-xl bg-cui-light p-3 sm:p-5">
        <EmailDesignPreview body="Hi Jordan,\n\nHere are the coverage options we discussed." design={design} includeSignature />
      </div>
    </div>}
  </CardBody></Card>;
}
