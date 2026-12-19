'use client';

import { useEffect, useState } from 'react';
import { Send, X } from 'lucide-react';
import type { EmailDocument } from '@crm/shared';
import { useEmailDocument } from '../../hooks/useEmailDocument';
import MessageComposer, { composerSendClass } from './MessageComposer';
import SalesTemplatePicker, { type SelectedSalesTemplate } from './SalesTemplatePicker';

export interface PrivateGmailDraft {
  to: string;
  subject: string;
  body: string;
  bodyDocument?: EmailDocument;
  template: SelectedSalesTemplate | null;
  useSignature: boolean;
}

export default function PrivateGmailComposer({ from, recipient, replySubject, sending, error, onSend, onClose, onDirtyChange }: {
  from: string;
  recipient?: string;
  replySubject?: string;
  sending: boolean;
  error: string;
  onSend: (draft: PrivateGmailDraft) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element {
  const [to, setTo] = useState(recipient ?? '');
  const [subject, setSubject] = useState(replySubject ?? '');
  const [body, setBody] = useState('');
  const [template, setTemplate] = useState<SelectedSalesTemplate | null>(null);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [useSignature, setUseSignature] = useState(false);
  const { bodyDocument, setBodyDocument } = useEmailDocument(body);
  const dirty = Boolean(body.trim() || (!recipient && (to.trim() || subject.trim())));
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  const busy = sending || templateBusy;
  const validAddress = /^[^\s@<>(),;"]+@[^\s@<>(),;"]+\.[^\s@<>(),;"]+$/.test(to.trim());
  const conversation = validAddress ? `unmatched:${to.trim().toLowerCase()}` : '';

  return <div className="shrink-0 border-t border-cui-border bg-white p-2 sm:px-3">
    {!recipient ? <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 text-xs">
      <span className="min-w-0 truncate text-cui-muted">{`New email · From ${from}`}</span>
      <button type="button" className="crm-button" disabled={busy} onClick={onClose}><X size={15} aria-hidden="true" /> Close</button>
    </div> : null}
    {!recipient ? <label className="mx-auto mb-1 block max-w-4xl text-xs font-semibold text-cui-muted">To
      <input aria-label="Email recipient" type="email" className="crm-input mt-1 w-full" value={to} readOnly={Boolean(recipient)}
        disabled={busy} onChange={(event) => setTo(event.target.value)} />
    </label> : null}
    {error ? <p role="alert" className="mx-auto mb-1 max-w-4xl text-sm text-cui-danger">{error}</p> : null}
    <label className="mx-auto mb-1 flex max-w-4xl items-center gap-2 text-xs font-medium text-cui-text">
      <input type="checkbox" checked={useSignature} disabled={busy} onChange={(event) => setUseSignature(event.target.checked)} />
      Use Shield signature
    </label>
    <MessageComposer subject={subject} body={body} onSubjectChange={setSubject} onBodyChange={setBody}
      disabled={busy} bodyPlaceholder="Write your reply..." subjectReadOnly={Boolean(recipient)} subjectHidden={Boolean(recipient)} compact={Boolean(recipient)} includeSignaturePreview={useSignature}
      sender={recipient ? <span className="block truncate text-xs text-cui-muted">{`Reply to ${recipient} · From ${from}`}</span> : undefined}
      bodyDocument={bodyDocument} onDocumentChange={setBodyDocument} emailDesign={template?.email_design}
      conversationKey={conversation || undefined}
      templates={conversation ? <SalesTemplatePicker key={conversation} conversation={conversation} disabled={busy}
        hasDraft={Boolean(body.trim())} onBusy={setTemplateBusy} appliedTemplate={template}
        onRemove={() => { setTemplate(null); setBody(''); if (!recipient) setSubject(''); }}
        onApply={(draft) => { if (!recipient) setSubject(draft.subject); setBody(draft.body); setTemplate(draft.template); }} /> : null}
      actions={<button type="button" className={composerSendClass} disabled={busy || !validAddress || (!recipient && !subject.trim()) || !body.trim()}
        onClick={() => onSend({ to: to.trim(), subject, body, bodyDocument, template, useSignature })}>
        <Send size={14} aria-hidden="true" />{sending ? 'Sending...' : 'Send email'}
      </button>} />
  </div>;
}
