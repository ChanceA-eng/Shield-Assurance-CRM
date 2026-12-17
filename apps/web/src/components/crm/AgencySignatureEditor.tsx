'use client';

import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EMAIL_DESIGN, emailDesignErrors, emailRowsText, type SalesTemplate } from '@crm/shared';
import type { SharedSignature } from '../../lib/shared-signature';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { initialEmailRows } from './EmailBlockWorkspace';
import TemplateCanvasEditor from './TemplateCanvasEditor';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { editableSignatureRows } from './signature-editor-rows';
import { SIGNATURE_FIELD_CATALOG } from '../../lib/signature-fields';

export default function AgencySignatureEditor(): JSX.Element {
  const [template, setTemplate] = useState<SalesTemplate | null>(null);
  const [revision, setRevision] = useState(0);
  const [baseline, setBaseline] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const saveButton = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const formattedInsert = useRef<((text: string) => void) | null>(null);
  const selection = useRef({ start: 0, end: 0 });
  useUnsavedChanges(Boolean(template && JSON.stringify(template) !== baseline));

  const load = async (): Promise<void> => {
    const data = await workspaceFetch<{ signature: SharedSignature | null }>('/api/settings/agency-signature');
    const signature = data.signature;
    const value: SalesTemplate = {
      id: 'agency-signature', name: '', category: 'First contact', subject: '', sms_body: '',
      email_body: signature?.body ?? '{{agency_name}}',
      email_design: { ...DEFAULT_EMAIL_DESIGN, rows: editableSignatureRows(signature?.rows ?? initialEmailRows(true), signature?.body ?? '{{agency_name}}') },
      revision: 0, archived: false, builtin: false,
    };
    setTemplate(value); setBaseline(JSON.stringify(value)); setRevision(signature?.revision ?? 0);
  };
  useEffect(() => {
    let active = true;
    void load().catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'The agency signature could not load.'); });
    return () => { active = false; };
  }, []);
  const insertTag = (tag: string): void => {
    if (!template) return;
    const { start, end } = selection.current;
    const token = `{{${tag}}}`;
    if (formattedInsert.current) { formattedInsert.current(token); return; }
    const body = template.email_body.slice(0, start) + token + template.email_body.slice(end);
    if (body.length > 2000) { setError('Keep the signature under 2,000 characters.'); return; }
    setTemplate({ ...template, email_body: body });
    const position = start + token.length;
    selection.current = { start: position, end: position };
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(position, position); });
  };
  return <Card><CardHeader actions={<button type="button" className="crm-button crm-button-primary" ref={saveButton}
    disabled={!template || busy || uploading} onClick={() => {
      if (!template?.email_design?.rows) return;
      const errors = emailDesignErrors(template.email_design, { allowMissingBody: true });
      const hasBody = template.email_design.rows.some((row) => row.columns.some((column) => column.some((block) => block.type === 'body')));
      const body = hasBody ? template.email_body : emailRowsText(template.email_design.rows, '').trim();
      if (errors.length || !body.trim()) { setError(errors.join(' ') || 'Enter signature text.'); return; }
      setBusy(true); setError(''); setNotice('');
      void workspaceFetch<{ signature: SharedSignature }>('/api/settings/agency-signature', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body, rows: template.email_design.rows, revision }),
      }).then((result) => {
        const saved = { ...template, email_body: result.signature.body, email_design: { ...template.email_design!, rows: result.signature.rows } };
        setTemplate(saved); setBaseline(JSON.stringify(saved)); setRevision(result.signature.revision); setNotice('Agency signature saved.');
      }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The agency signature could not save.'))
        .finally(() => setBusy(false));
    }}>{busy ? 'Saving...' : 'Save signature'}</button>}>Agency signature</CardHeader>
    <CardBody>
      {error ? <p role="alert" className="mb-2 text-sm text-cui-danger">{error} <button type="button" className="underline" onClick={() => {
        if (template && JSON.stringify(template) !== baseline && !window.confirm('Discard unsaved signature changes?')) return;
        void load().then(() => setError('')).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The agency signature could not load.'));
      }}>Reload</button></p> : null}
      {notice ? <p role="status" className="mb-2 text-sm text-cui-success">{notice}</p> : null}
      {!template && !error ? <p role="status" className="text-sm text-cui-muted">Loading signature...</p> : null}
      {template ? <div className={expanded ? 'fixed inset-0 z-[60] flex flex-col overflow-hidden bg-cui-panel' : 'flex h-[min(75vh,760px)] min-h-[480px] flex-col overflow-hidden rounded border border-cui-border'}>
        <TemplateCanvasEditor signatureWorkspace template={template} onChange={(value) => { setTemplate(value); setNotice(''); }}
          headerActions={<div className="flex gap-2">
            {expanded ? <button type="button" className="crm-button crm-button-primary" disabled={busy || uploading} onClick={() => saveButton.current?.click()}>{busy ? 'Saving...' : 'Save signature'}</button> : null}
            <button type="button" className="crm-button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Exit full screen' : 'Full screen'}</button>
          </div>}
          disabled={busy || uploading} onUpload={setUploading} settings={null} channelControl={null} insertTextRef={formattedInsert}
          bodyRef={(element) => { input.current = element; }} onBodySelection={(element) => {
            selection.current = { start: element.selectionStart, end: element.selectionEnd };
          }}
          tags={<div className="flex flex-wrap gap-1">{SIGNATURE_FIELD_CATALOG
            .map(([key, label]) => <button key={key} type="button" className="crm-button px-2 text-xs" onClick={() => insertTag(key)}>{label}</button>)}
            <p className="basis-full text-xs text-cui-muted">For a missing value, add a fallback: {'{{agent_phone | Call the office}}'}</p></div>} />
      </div> : null}
    </CardBody>
  </Card>;
}
