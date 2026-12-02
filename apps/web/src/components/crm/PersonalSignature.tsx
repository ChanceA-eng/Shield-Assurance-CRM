'use client';
import { useEffect, useRef, useState } from 'react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { Card, CardHeader } from '../ui/Card';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { DEFAULT_EMAIL_DESIGN, documentFromText, emailDesignErrors, type EmailDocument, type SalesTemplate } from '@crm/shared';
import { initialEmailRows } from './EmailBlockWorkspace';
import SignaturePreferences from './SignaturePreferences';
import TemplateCanvasEditor from './TemplateCanvasEditor';
import type { AccountData, LoadInitialAccount } from '../../lib/account-data';

interface Saved { text: string; document?: EmailDocument }

const toTemplate = (account: AccountData): SalesTemplate => ({
  id: 'personal-signature', name: '', category: 'First contact', subject: '', sms_body: '',
  email_body: account.signature,
  email_design: { ...DEFAULT_EMAIL_DESIGN, rows: account.signatureRows ?? initialEmailRows() },
  revision: 0, archived: false, builtin: false,
});

export default function PersonalSignature({ loadInitialAccount, initialAccount = null }: { loadInitialAccount: LoadInitialAccount; initialAccount?: AccountData | null }): JSX.Element {
  const [account, setAccount] = useState<AccountData | null>(initialAccount);
  const [template, setTemplate] = useState<SalesTemplate | null>(initialAccount ? toTemplate(initialAccount) : null);
  const [baseline, setBaseline] = useState(initialAccount ? JSON.stringify(toTemplate(initialAccount)) : '');
  const saved = useRef<Saved>({ text: initialAccount?.signature ?? '', document: initialAccount?.signatureDocument });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const selection = useRef({ start: 0, end: 0 });
  useUnsavedChanges(Boolean(template && JSON.stringify(template) !== baseline));

  const apply = (result: AccountData): void => {
    const value = toTemplate(result);
    saved.current = { text: result.signature, document: result.signatureDocument };
    setAccount(result); setTemplate(value); setBaseline(JSON.stringify(value));
  };
  const load = (initial = false): Promise<void> => (initial ? loadInitialAccount() : workspaceFetch<AccountData>('/api/account'))
    .then((result) => { apply(result); setError(''); })
    .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Signature could not load.'));
  useEffect(() => {
    if (!initialAccount) void load(true);
  }, [initialAccount, loadInitialAccount]);

  const insertText = (text: string): void => {
    if (!template || !text.trim()) return;
    const { start, end } = selection.current;
    const body = template.email_body.slice(0, start) + text + template.email_body.slice(end);
    if (body.length > 2000) { setError('Keep the signature under 2,000 characters.'); return; }
    setTemplate({ ...template, email_body: body });
    const position = start + text.length;
    selection.current = { start: position, end: position };
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(position, position); });
  };
  const save = (): void => {
    if (!template?.email_design?.rows) return;
    const errors = emailDesignErrors(template.email_design);
    if (errors.length) { setError(errors.join(' ')); return; }
    const text = template.email_body.trim() ? template.email_body : '';
    const document = text === saved.current.text ? saved.current.document : text ? documentFromText(text) : undefined;
    setBusy(true); setError(''); setNotice('');
    void workspaceFetch<{ message: string }>('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signature: text, signatureDocument: document, signatureRows: text ? template.email_design.rows : undefined }) })
      .then((result) => { setNotice(result.message); return load(); })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Signature could not save.'))
      .finally(() => setBusy(false));
  };

  return <div className="space-y-4"><SignaturePreferences /><Card><CardHeader actions={<button type="button" disabled={!template || busy || uploading}
    className="crm-button crm-button-primary" onClick={save}>{busy ? 'Saving...' : 'Save my signature'}</button>}>My signature</CardHeader>
    <div className="p-4">
      {error ? <p role="alert" className="mb-2 text-sm text-cui-danger">{error} {!template ? <button type="button" className="underline" onClick={() => void load()}>Retry</button> : null}</p> : null}
      {notice ? <p role="status" className="mb-2 text-sm text-cui-success">{notice}</p> : null}
      {template ? <div className="flex h-[min(75vh,760px)] min-h-[480px] flex-col overflow-hidden rounded border border-cui-border">
        <TemplateCanvasEditor signatureWorkspace template={template} onChange={(value) => { setTemplate(value); setNotice(''); }}
          disabled={busy || uploading} onUpload={setUploading} settings={null} channelControl={null}
          bodyRef={(element) => { input.current = element; }} onBodySelection={(element) => {
            selection.current = { start: element.selectionStart, end: element.selectionEnd };
          }}
          tags={<div className="flex flex-wrap gap-1">{([['Name', account?.full_name], ['Phone', account?.contact_phone], ['Email', account?.email]] as const)
            .filter(([, value]) => value).map(([label, value]) => <button key={label} type="button" className="crm-button"
              onClick={() => insertText(value ?? '')}>{label}</button>)}</div>} />
      </div> : !error ? <p className="text-sm text-cui-muted">Loading...</p> : null}
    </div>
  </Card></div>;
}
