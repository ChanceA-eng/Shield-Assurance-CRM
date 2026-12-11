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
  const { bodyDocument, setBodyDocument } = useEmailDocument(body);
  const dirty = Boolean(body.trim() || (!recipient && (to.trim() || subject.trim())));
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  const busy = sending || templateBusy;
  const validAddress = /^[^\s@<>(),;"]+@[^\s@<>(),;"]+\.[^\s@<>(),;"]+$/.test(to.trim());
  const conversation = validAddress ? `unmatched:${to.trim().toLowerCase()}` : '';

  return <div className="shrink-0 border-t border-cui-border bg-white p-3">
    <div className="mx-auto mb-2 flex max-w-4xl items-center justify-between gap-2 text-sm">
      <strong>{recipient ? 'Reply' : 'New email'}</strong>
      <button type="button" className="crm-button" disabled={busy} onClick={onClose}><X size={15} aria-hidden="true" /> Close</button>
    </div>
    <div className="mx-auto mb-1 max-w-4xl text-xs text-cui-muted">From: {from}</div>
    <label className="mx-auto mb-1 block max-w-4xl text-xs font-semibold text-cui-muted">To
      <input aria-label="Email recipient" type="email" className="crm-input mt-1 w-full" value={to} readOnly={Boolean(recipient)}
        disabled={busy} onChange={(event) => setTo(event.target.value)} />
    </label>
    {error ? <p role="alert" className="mx-auto mb-1 max-w-4xl text-sm text-cui-danger">{error}</p> : null}
    <MessageComposer subject={subject} body={body} onSubjectChange={setSubject} onBodyChange={setBody}
      disabled={busy} bodyPlaceholder="Write your email..." subjectReadOnly={Boolean(recipient)} includeSignaturePreview
      bodyDocument={bodyDocument} onDocumentChange={setBodyDocument} emailDesign={template?.email_design}
      conversationKey={conversation || undefined}
      templates={conversation ? <SalesTemplatePicker key={conversation} conversation={conversation} disabled={busy}
        hasDraft={Boolean(body.trim())} onBusy={setTemplateBusy} appliedTemplate={template}
        onRemove={() => { setTemplate(null); setBody(''); if (!recipient) setSubject(''); }}
        onApply={(draft) => { if (!recipient) setSubject(draft.subject); setBody(draft.body); setTemplate(draft.template); }} /> : null}
      actions={<button type="button" className={composerSendClass} disabled={busy || !validAddress || (!recipient && !subject.trim()) || !body.trim()}
        onClick={() => onSend({ to: to.trim(), subject, body, bodyDocument, template })}>
        <Send size={14} aria-hidden="true" />{sending ? 'Sending...' : 'Send email'}
      </button>} />
  </div>;
}
