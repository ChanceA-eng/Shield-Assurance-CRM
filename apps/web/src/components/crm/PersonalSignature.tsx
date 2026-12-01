'use client';
import { useEffect, useRef, useState } from 'react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { documentFromText, emailDocumentText, type EmailDocument, type EmailRow } from '@crm/shared';
import EmailTextEditor from './EmailTextEditor';
import EmailBlockWorkspace, { initialEmailRows } from './EmailBlockWorkspace';
import EmailDesignPreview from './EmailDesignPreview';
import SignaturePreferences from './SignaturePreferences';
import type { AccountData, LoadInitialAccount } from '../../lib/account-data';
export default function PersonalSignature({ loadInitialAccount, initialAccount = null }: { loadInitialAccount: LoadInitialAccount; initialAccount?: AccountData | null }): JSX.Element {
  const initialDocument = initialAccount?.signatureDocument
    ?? (initialAccount ? documentFromText(initialAccount.signature) : undefined);
  const [signature, setSignature] = useState(initialAccount?.signature ?? '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(Boolean(initialAccount));
  const [savedSignature, setSavedSignature] = useState(initialAccount?.signature ?? '');
  const [document, setDocument] = useState<EmailDocument | undefined>(initialDocument);
  const [rows, setRows] = useState<EmailRow[] | undefined>(initialAccount?.signatureRows);
  const [savedDesign, setSavedDesign] = useState(initialAccount
    ? JSON.stringify({ document: initialDocument, rows: initialAccount.signatureRows }) : '');
  const [uploading, setUploading] = useState(false);
  const [details, setDetails] = useState({ name: initialAccount?.full_name ?? '', role: '', phone: initialAccount?.contact_phone ?? '', email: initialAccount?.email ?? '' });
  const buildFromDetails = (): void => {
    const text = [details.name, details.role, details.phone, details.email].map((line) => line.trim()).filter(Boolean).join('\n');
    if (!text) return;
    if (signature.trim() && !window.confirm('Replace the signature text with these details? Formatting in the text will be reset.')) return;
    setDocument(documentFromText(text)); setSignature(text); setNotice('');
  };
  useUnsavedChanges(ready && (signature !== savedSignature || JSON.stringify({ document, rows }) !== savedDesign));
  const loadVersion = useRef(0);
  const load = (initial = false): void => {
    const version = ++loadVersion.current;
    setError(''); setReady(false);
    const request = initial ? loadInitialAccount() : workspaceFetch<AccountData>('/api/account');
    void request.then((result) => {
      if (version === loadVersion.current) {
        const document = result.signatureDocument ?? documentFromText(result.signature);
        setDetails((value) => ({ ...value, name: value.name || result.full_name || '', phone: value.phone || result.contact_phone || '', email: value.email || result.email || '' }));
        setSignature(result.signature); setDocument(document); setRows(result.signatureRows);
        setSavedDesign(JSON.stringify({ document, rows: result.signatureRows })); setSavedSignature(result.signature); setReady(true);
      }
    }).catch((failure: unknown) => {
      if (version === loadVersion.current) setError(failure instanceof Error ? failure.message : 'Signature could not load.');
    });
  };
  useEffect(() => {
    if (!initialAccount) load(true);
    return () => { loadVersion.current++; };
  }, [initialAccount, loadInitialAccount]);
  return <div className="space-y-4"><SignaturePreferences /><Card><CardHeader actions={<button type="submit" form="personal-signature-editor" disabled={busy || !ready || uploading}
    className="crm-button crm-button-primary">{busy ? 'Saving...' : 'Save my signature'}</button>}>My email signature</CardHeader><CardBody>
    {error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error} {!ready ? <button type="button" className="underline" onClick={() => load()}>Retry</button> : null}</p> : null}
    {notice ? <p role="status" className="mb-3 text-sm text-green-800">{notice}</p> : null}
    <form id="personal-signature-editor" className="space-y-3" onSubmit={(event) => {
      event.preventDefault(); if (!ready || busy || uploading) return; setBusy(true); setError(''); setNotice('');
      void workspaceFetch<{ message: string }>('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signature, signatureDocument: document, signatureRows: rows }) }).then((result) => {
          if (!signature.trim()) setRows(undefined);
          setSavedSignature(signature); setSavedDesign(JSON.stringify({ document, rows: signature.trim() ? rows : undefined })); setNotice(result.message);
        })
        .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Signature could not save.'))
        .finally(() => setBusy(false));
    }}>
      <div className="grid items-start gap-4 lg:grid-cols-2">
      <fieldset disabled={busy || !ready || uploading} className="min-w-0 space-y-3">
      <details className="rounded border border-cui-border p-3" open={ready && !signature.trim()}>
        <summary className="cursor-pointer text-sm font-semibold">Start from my details</summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {([['name', 'Name', 120], ['role', 'Role', 120], ['phone', 'Phone', 40], ['email', 'Email', 254]] as const).map(([key, label, max]) =>
            <label key={key} className="block text-xs font-semibold">{label}<input className="crm-input mt-1" maxLength={max} value={details[key]}
              onChange={(event) => setDetails({ ...details, [key]: event.target.value })} /></label>)}
        </div>
        <button type="button" className="crm-button mt-3" onClick={buildFromDetails}>Use these details</button>
      </details>
      <EmailTextEditor label="Signature" value={document} disabled={busy || !ready || uploading} onChange={(value) => {
        setDocument(value); setSignature(emailDocumentText(value)); setNotice('');
      }} />
      {rows ? <EmailBlockWorkspace rows={rows} onChange={setRows} onBusy={setUploading} bodyLabel="Signature text"
        imageEndpoint="/api/account/signature-image" /> : <button type="button" className="crm-button" onClick={() => setRows(initialEmailRows())}>Add signature layout, images and buttons</button>}
      {rows ? <button type="button" className="crm-button" onClick={() => {
        if (window.confirm('Remove the signature layout, including its images and buttons? Save to keep the change.')) setRows(undefined);
      }}>Remove signature layout</button> : null}
      </fieldset>
      <div className="min-w-0 rounded border border-cui-border bg-cui-light p-3 lg:sticky lg:top-3">
        {ready && signature ? <EmailDesignPreview body={`-- \n${signature}`}
          formatting={{ signatureDocument: document, signatureRows: rows }} /> : <p className="text-sm text-cui-muted">Your signature preview will appear here.</p>}
      </div>
      </div>
      <p className="text-xs text-cui-muted">Select “My personal signature” above to use this instead of the agency signature.</p>
    </form>
  </CardBody></Card></div>;
}
