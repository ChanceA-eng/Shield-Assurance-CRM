'use client';

import { useEffect, useRef, useState } from 'react';
import { emailContentKey, hasSignatureRow, renderSalesTemplate, salesFields, type SalesFacts, type SalesTemplate } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import EmailDesignPreview from './EmailDesignPreview';
import EmailProviderControl, { type EmailProviderChoice } from './EmailProviderControl';

interface Recipient { key: string; name: string; email: string | null; can_email: boolean }

export default function TemplateSendPanel({ template, saved, onClose, onBusy }: {
  template: SalesTemplate; saved: SalesTemplate | undefined; onClose: () => void; onBusy: (busy: boolean) => void;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [total, setTotal] = useState(0);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [facts, setFacts] = useState<SalesFacts>({});
  const [draft, setDraft] = useState({ subject: '', body: '' });
  const [prepared, setPrepared] = useState(false);
  const [provider, setProvider] = useState<EmailProviderChoice>('default');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const recipientRequest = useRef(0);
  const fields = salesFields(template, 'email');
  const designMatches = Boolean(saved && !saved.archived && saved.revision === template.revision
    && emailContentKey(saved.email_design) === emailContentKey(template.email_design));
  const preview = renderSalesTemplate(template, 'email', facts);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void workspaceFetch<{ conversations: Recipient[]; total: number }>(`/api/communication/inbox?${new URLSearchParams({ q: query, page: String(page) })}`)
        .then((result) => { if (active) { setRecipients(result.conversations); setTotal(result.total); setListError(''); } })
        .catch((failure: unknown) => { if (active) setListError(failure instanceof Error ? failure.message : 'Conversations could not be loaded.'); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query, page]);
  const selectRecipient = async (choice: Recipient): Promise<void> => {
    const version = ++recipientRequest.current;
    setRecipient(choice); setFacts({}); setPrepared(false); setConfirmed(false); setLoading(true); setError('');
    try {
      const result = await workspaceFetch<{ facts: SalesFacts }>(`/api/sales-templates?conversation=${encodeURIComponent(choice.key)}`);
      if (version === recipientRequest.current) { setFacts(result.facts); setDraft({ subject: '', body: '' }); }
    } catch (failure) {
      if (version === recipientRequest.current) { setRecipient(null); setError(failure instanceof Error ? failure.message : 'Contact details could not be loaded.'); }
    } finally { if (version === recipientRequest.current) setLoading(false); }
  };
  const startReview = (): void => {
    setDraft({ subject: preview.subject, body: preview.body }); setPrepared(true); setConfirmed(false);
  };
  const send = async (): Promise<void> => {
    if (!saved || !recipient || !confirmed || !designMatches || !draft.body.trim() || !draft.subject.trim() || busy || sent) return;
    setBusy(true); onBusy(true); setAttempted(true); setError('');
    try {
      await workspaceFetch('/api/communication-log', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: requestId.current, conversation_key: recipient.key, to: recipient.email,
          channel: 'email', direction: 'outbound', automation_type: 'manual', subject: draft.subject, body: draft.body,
          email_provider: provider === 'gmail' ? 'gmail' : 'resend',
          sales_template: { id: saved.id, revision: saved.revision, ...(saved.email_design ? { email_design: saved.email_design } : {}) } }),
      });
      setSent(true);
    } catch (failure) {
      setError(`${failure instanceof Error ? failure.message : 'The send could not be confirmed.'} Check the conversation and provider before retrying; do not start a new send if acceptance is uncertain.`);
    } finally { setBusy(false); onBusy(false); }
  };
  return <section aria-label="Send email" className="min-h-0 flex-1 overflow-y-auto p-4">
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Send email</h2>
        <button type="button" className="crm-button" disabled={busy} onClick={onClose}>Back to editor</button></div>
      {!designMatches ? <p role="alert" className="text-sm text-cui-danger">Save this template’s design before sending. Message edits below will not change the shared template.</p> : null}
      {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
      {listError ? <p role="alert" className="text-sm text-cui-danger">{listError}</p> : null}
      {sent ? <p role="status" className="text-sm text-cui-success">Accepted by the email provider and recorded in the conversation.</p> : null}
      <fieldset disabled={busy || attempted || sent} className="space-y-4">
        <label className="block text-xs font-semibold">Find a conversation
          <input className="crm-input mt-1" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }}
            placeholder="Search name or email" /></label>
        <div className="flex flex-wrap gap-2">{recipients.filter((item) => item.can_email && item.email).map((item) =>
          <button type="button" key={item.key} className="crm-button" aria-pressed={recipient?.key === item.key}
            onClick={() => void selectRecipient(item)}>{item.name} · {item.email}</button>)}</div>
        <div className="flex gap-2 text-xs"><button type="button" className="crm-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className="crm-button" disabled={(page + 1) * 25 >= total} onClick={() => setPage(page + 1)}>Next</button></div>
        {loading ? <p role="status" className="text-sm text-cui-muted">Loading details...</p> : null}
        {recipient && !loading ? <>
          <p className="text-sm font-semibold">To: {recipient.name} · {recipient.email}</p>
          <EmailProviderControl value={provider} onChange={setProvider} disabled={busy || attempted} />
          {fields.map((field) => <label key={field} className="block text-xs font-semibold">{field.replace(/_/g, ' ')}
            <input className="crm-input mt-1" maxLength={2000} value={facts[field] ?? ''}
              readOnly={field === 'agent_name' || field === 'agency_name'}
              onChange={(event) => { setFacts({ ...facts, [field]: event.target.value }); setPrepared(false); setConfirmed(false); }} /></label>)}
          <button type="button" className="crm-button" disabled={Boolean(preview.missing.length)}
            onClick={startReview}>Prepare email</button>
          {preview.missing.length ? <p className="text-xs text-cui-danger">Complete: {preview.missing.join(', ')}</p> : null}
          {prepared ? <>
            <label className="block text-xs font-semibold">Subject<input className="crm-input mt-1" value={draft.subject} maxLength={1000}
              onChange={(event) => { setDraft({ ...draft, subject: event.target.value }); setConfirmed(false); }} /></label>
            <label className="block text-xs font-semibold">Message<textarea className="crm-input mt-1" rows={8} maxLength={10000} value={draft.body}
              onChange={(event) => { setDraft({ ...draft, body: event.target.value }); setConfirmed(false); }} /></label>
            <EmailDesignPreview body={draft.body} design={saved?.email_design} includeSignature />
            <p className="text-xs text-cui-muted">{hasSignatureRow(saved?.email_design?.rows) ? 'This email uses the signature in the template.' : 'Your sending signature is added automatically.'}</p>
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              I verified the recipient and email details.</label>
          </> : null}
        </> : null}
      </fieldset>
      {recipient && prepared && !sent ? <button type="button" className="crm-button crm-button-primary"
        disabled={busy || attempted || !confirmed || !designMatches || !draft.subject.trim() || !draft.body.trim()} onClick={() => void send()}>{busy ? 'Sending...' : 'Send email'}</button> : null}
    </div>
  </section>;
}
