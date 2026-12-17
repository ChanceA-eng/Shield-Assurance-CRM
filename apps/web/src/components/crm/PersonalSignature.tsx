'use client';
import { useEffect, useRef, useState } from 'react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { Card, CardHeader } from '../ui/Card';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { DEFAULT_EMAIL_DESIGN, documentFromText, emailDesignErrors, emailRowsText, type EmailDocument, type EmailRow, type SalesTemplate } from '@crm/shared';
import { initialEmailRows } from './EmailBlockWorkspace';
import TemplateCanvasEditor from './TemplateCanvasEditor';
import type { AccountData, LoadInitialAccount } from '../../lib/account-data';
import { editableSignatureRows } from './signature-editor-rows';
import { SIGNATURE_FIELD_CATALOG } from '../../lib/signature-fields';

interface Saved { text: string; document?: EmailDocument }

const toTemplate = (account: AccountData): SalesTemplate => ({
  id: 'personal-signature', name: '', category: 'First contact', subject: '', sms_body: '',
  email_body: account.signature,
  email_design: { ...DEFAULT_EMAIL_DESIGN, rows: editableSignatureRows(account.signatureRows ?? initialEmailRows(true), account.signature, account.signatureDocument) },
  revision: 0, archived: false, builtin: false,
});

export default function PersonalSignature({ loadInitialAccount, initialAccount = null }: { loadInitialAccount: LoadInitialAccount; initialAccount?: AccountData | null }): JSX.Element {
  const [template, setTemplate] = useState<SalesTemplate | null>(null);
  const [baseline, setBaseline] = useState('');
  const saved = useRef<Saved>({ text: initialAccount?.signature ?? '', document: initialAccount?.signatureDocument });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [hasPersonal, setHasPersonal] = useState(Boolean(initialAccount?.signature.trim()));
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const formattedInsert = useRef<((text: string) => void) | null>(null);
  const selection = useRef({ start: 0, end: 0 });
  useUnsavedChanges(Boolean(template && JSON.stringify(template) !== baseline));

  const apply = (result: AccountData): void => {
    const value = toTemplate(result);
    saved.current = { text: result.signature, document: result.signatureDocument };
    setTemplate(value); setBaseline(JSON.stringify(value));
  };
  const agencyDesign = async (): Promise<{ signature: string; signatureRows: EmailRow[] }> => {
    const agency = await workspaceFetch<{ signature: string; signatureRows?: EmailRow[] }>('/api/account/signature-settings?source=agency');
    if (!agency.signature.trim() || !agency.signatureRows) throw new Error('Ask an administrator to save the agency signature before customizing yours.');
    return { signature: agency.signature, signatureRows: structuredClone(agency.signatureRows) };
  };
  const load = (initial = false): Promise<void> => (initial ? loadInitialAccount() : workspaceFetch<AccountData>('/api/account'))
    .then(async (result) => {
      setHasPersonal(Boolean(result.signature.trim()));
      if (!result.signature.trim()) {
        const agency = await agencyDesign();
        result = { ...result, ...agency, signatureDocument: undefined };
      }
      apply(result); setError('');
    })
    .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Signature could not load.'));
  useEffect(() => {
    void load(true);
  }, [loadInitialAccount]);

  const insertText = (text: string): void => {
    if (!template || !text.trim()) return;
    if (formattedInsert.current) { formattedInsert.current(text); return; }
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
    const errors = emailDesignErrors(template.email_design, { allowMissingBody: true });
    if (errors.length) { setError(errors.join(' ')); return; }
    const hasBody = template.email_design.rows.some((row) => row.columns.some((column) => column.some((block) => block.type === 'body')));
    const text = hasBody ? template.email_body : emailRowsText(template.email_design.rows, '').trim();
    if (!text.trim()) { setError('Add signature text before saving.'); return; }
    const document = text === saved.current.text && saved.current.document ? saved.current.document : documentFromText(text);
    setBusy(true); setError(''); setNotice('');
    void workspaceFetch<{ message: string }>('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signature: text, signatureDocument: document, signatureRows: text ? template.email_design.rows : undefined }) })
      .then((result) => { setNotice(result.message); return load(); })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Signature could not save.'))
      .finally(() => setBusy(false));
  };

  const useAgencySignature = (): void => {
    if (!window.confirm('Stop using your own signature? Your emails will use the agency signature, and your saved copy will be removed.')) return;
    setBusy(true); setError(''); setNotice('');
    void workspaceFetch<{ message: string }>('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signature: '' }) })
      .then(() => { setNotice('Your emails now use the agency signature.'); return load(); })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The agency signature could not be applied.'))
      .finally(() => setBusy(false));
  };

  return <div className="space-y-4"><Card><CardHeader actions={<div className="flex flex-wrap gap-2">
    <button type="button" className="crm-button" disabled={!template || busy || uploading || !hasPersonal} onClick={useAgencySignature}>Use agency signature</button>
    <button type="button" className="crm-button" disabled={!template || busy || uploading} onClick={() => {
      if (!template || !window.confirm('Replace this editor with a copy of the current agency signature? Your saved signature will not change until you save.')) return;
      setBusy(true); setError(''); setNotice('');
      void agencyDesign().then((agency) => {
        setTemplate({ ...template, email_body: agency.signature, email_design: { ...DEFAULT_EMAIL_DESIGN, rows: editableSignatureRows(agency.signatureRows, agency.signature) } });
        setNotice('Agency design loaded. Save to use your copy.');
      }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The agency signature could not load.'))
        .finally(() => setBusy(false));
    }}>Use agency design</button>
    <button type="button" disabled={!template || busy || uploading}
      className="crm-button crm-button-primary" onClick={save}>{busy ? 'Saving...' : 'Save my signature'}</button>
  </div>}>My signature</CardHeader>
    <div className="p-4">
      {error ? <p role="alert" className="mb-2 text-sm text-cui-danger">{error} {!template ? <button type="button" className="underline" onClick={() => void load()}>Retry</button> : null}</p> : null}
      {notice ? <p role="status" className="mb-2 text-sm text-cui-success">{notice}</p> : null}
      {template ? <div className="flex h-[min(75vh,760px)] min-h-[480px] flex-col overflow-hidden rounded border border-cui-border">
        <TemplateCanvasEditor signatureWorkspace template={template} onChange={(value) => { setTemplate(value); setNotice(''); }}
          disabled={busy || uploading} onUpload={setUploading} settings={null} channelControl={null} insertTextRef={formattedInsert}
          bodyRef={(element) => { input.current = element; }} onBodySelection={(element) => {
            selection.current = { start: element.selectionStart, end: element.selectionEnd };
          }}
          tags={<div className="flex flex-wrap gap-1">{SIGNATURE_FIELD_CATALOG
            .map(([field, label]) => <button key={field} type="button" className="crm-button"
              onClick={() => insertText(`{{${field}}}`)}>{label}</button>)}
            <p className="basis-full text-xs text-cui-muted">For a missing value, add a fallback: {'{{agent_phone | Call the office}}'}</p></div>} />
      </div> : !error ? <p className="text-sm text-cui-muted">Loading...</p> : null}
    </div>
  </Card></div>;
}
