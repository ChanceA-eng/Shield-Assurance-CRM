'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, Inbox, Link2, Paperclip, PenLine, Reply, Search, X } from 'lucide-react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import ConversationHistory from './ConversationHistory';
import PrivateGmailComposer, { type PrivateGmailDraft } from './PrivateGmailComposer';
import type { PrivateGmailReplyPreview } from '../../lib/private-gmail-send';

type Thread = { id: string; from: string; subject: string; date: string; snippet: string; unread: boolean; isContact: boolean };
type Message = { id: string; from: string; to: string; subject: string; date: string; text: string; html: string; attachments: Array<{ name: string }> };
type Contact = { kind: 'lead' | 'client'; id: string; name: string; email: string | null };
type Page = { email: string; sharedSync: boolean; threads: Thread[]; nextPageToken: string | null };

function EmailBody({ message }: { message: Message }): JSX.Element {
  const [plain, setPlain] = useState(!message.html);
  const [images, setImages] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);
  const hasRemoteImages = /<img\b[^>]*\bsrc="https:\/\//i.test(message.html);
  const csp = `default-src 'none'; img-src data:${images ? ' https:' : ''}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  const srcDoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><style>body{margin:0;font:14px/1.5 Arial,sans-serif}img{max-width:100%;height:auto}</style></head><body>${message.html}</body></html>`;

  return <div className="mt-4">
    {message.html ? <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      <button type="button" className="text-cui-primary-strong underline" onClick={() => setPlain(!plain)}>{plain ? 'Show formatted email' : 'Show plain text'}</button>
      {hasRemoteImages && !plain ? <button type="button" className="text-cui-primary-strong underline" onClick={() => setImages(!images)}>
        {images ? 'Block external images' : 'Show external images (may track opens)'}
      </button> : null}
    </div> : null}
    {plain ? <div className="whitespace-pre-wrap break-words text-sm">{message.text || 'This message has no text.'}</div>
      : <div role="region" aria-label="Formatted email, scroll horizontally if needed" tabIndex={0} className="max-w-full overflow-x-auto"><iframe ref={frame} title={`Email from ${message.from || 'sender'}`} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer" srcDoc={srcDoc} className="block w-full border-0 bg-white" style={{ height: 100, minWidth: 600 }}
        onLoad={() => {
          observer.current?.disconnect();
          const element = frame.current;
          const body = element?.contentDocument?.body;
          if (!element || !body) return;
          const resize = (): void => { element.style.height = `${Math.max(40, body.scrollHeight)}px`; };
          resize();
          observer.current = new ResizeObserver(resize);
          observer.current.observe(body);
        }} /></div>}
  </div>;
}

function ConversationMessage({ message, initiallyOpen }: { message: Message; initiallyOpen: boolean }): JSX.Element {
  const [expanded, setExpanded] = useState(initiallyOpen);
  return <details data-history-id={message.id} open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)} className="min-w-0 overflow-hidden rounded border border-cui-border bg-white p-3 text-cui-text">
    <summary className="flex cursor-pointer list-none items-start gap-3 rounded hover:bg-cui-light">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cui-primary/10 text-sm font-semibold text-cui-primary-strong" aria-hidden="true">{(message.from.trim()[0] || '?').toUpperCase()}</span>
      <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{message.from || 'Unknown sender'}</span><span className="block truncate text-xs text-cui-muted">To: {message.to || 'Unknown recipient'}</span></span>
      <time className="shrink-0 text-xs text-cui-muted" dateTime={message.date}>{new Date(message.date).toLocaleString()}</time>
    </summary>
    <div className="min-w-0 sm:pl-12">
      <EmailBody message={message} />
      {message.attachments.length ? <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-cui-muted">
        <Paperclip size={15} aria-hidden="true" /><span>{message.attachments.map((item) => item.name).join(', ')}</span><span>Open in Gmail to view attachments.</span>
      </div> : null}
    </div>
  </details>;
}

export default function PrivateGmailInbox({ canSend, onDraftDirtyChange, onSendingChange }: {
  canSend: boolean;
  onDraftDirtyChange: (dirty: boolean) => void;
  onSendingChange: (sending: boolean) => void;
}): JSX.Element {
  const [page, setPage] = useState<Page | null>(null);
  const [selected, setSelected] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [tokens, setTokens] = useState<string[]>(['']);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'contacts' | 'other'>('contacts');
  const [contactSearch, setContactSearch] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [chosen, setChosen] = useState<Contact | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [composer, setComposer] = useState<'new' | 'reply' | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [replyPreview, setReplyPreview] = useState<PrivateGmailReplyPreview | null>(null);
  const [replyUnavailable, setReplyUnavailable] = useState('');
  const sendRequest = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const handleDraftDirtyChange = useCallback((dirty: boolean): void => {
    setDraftDirty(dirty); onDraftDirtyChange(dirty);
  }, [onDraftDirtyChange]);
  const discardDraft = (): boolean => !sending && (!draftDirty || window.confirm('Discard your unsent Gmail draft?'));
  const listRequest = useRef(0);
  const threadRequest = useRef(0);
  const contactRequest = useRef(0);

  const load = useCallback(async (token: string, value: string): Promise<void> => {
    const serial = ++listRequest.current;
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ ...(token ? { pageToken: token } : {}), ...(value ? { q: value } : {}) });
      const result = await workspaceFetch<Page>(`/api/gmail/private?${params}`);
      if (serial === listRequest.current) setPage(result);
    } catch (failure) {
      if (serial === listRequest.current) { setPage(null); setError(failure instanceof Error ? failure.message : 'Gmail inbox could not be loaded.'); }
    } finally { if (serial === listRequest.current) setLoading(false); }
  }, []);
  useEffect(() => {
    void load('', '');
    return () => { listRequest.current++; threadRequest.current++; contactRequest.current++; };
  }, [load]);

  const open = async (thread: Thread, afterSend = false): Promise<void> => {
    if (!afterSend && composer && !discardDraft()) return;
    const serial = ++threadRequest.current;
    contactRequest.current++;
    setComposer(null);
    setSelected(thread); setMessages([]); setContacts([]); setChosen(null); setContactSearch(''); setLinkOpen(false); setSendError('');
    setReplyPreview(null); setReplyUnavailable(''); sendRequest.current = null;
    setNotice(''); setError(''); setThreadLoading(true);
    try {
      const result = await workspaceFetch<{ messages: Message[]; replyPreview: PrivateGmailReplyPreview | null; replyUnavailable?: string }>(`/api/gmail/private?${new URLSearchParams({ thread: thread.id })}`);
      if (serial === threadRequest.current) {
        setMessages(result.messages); setReplyPreview(result.replyPreview ?? null); setReplyUnavailable(result.replyUnavailable ?? '');
      }
    } catch (failure) {
      if (serial === threadRequest.current) setError(failure instanceof Error ? failure.message : 'Gmail conversation could not be loaded.');
    } finally { if (serial === threadRequest.current) setThreadLoading(false); }
  };
  const findContacts = async (): Promise<void> => {
    const serial = ++contactRequest.current;
    setChosen(null); setError('');
    try {
      const result = await workspaceFetch<{ contacts: Contact[] }>(`/api/gmail/private?${new URLSearchParams({ contacts: contactSearch })}`);
      if (serial === contactRequest.current) setContacts(result.contacts);
    } catch (failure) {
      if (serial === contactRequest.current) setError(failure instanceof Error ? failure.message : 'Records could not be found.');
    }
  };
  const link = async (): Promise<void> => {
    if (!selected || !chosen || !window.confirm(`Share the current messages in this Gmail conversation with the CRM record ${chosen.name}?`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await workspaceFetch<{ linked: number }>('/api/gmail/private', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thread: selected.id, type: chosen.kind, record: chosen.id, confirmShare: true }),
      });
      setNotice(result.linked ? `${result.linked} message(s) linked to ${chosen.name}.` : `Messages are already linked to ${chosen.name}.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Conversation could not be linked.'); }
    finally { setBusy(false); }
  };
  const send = async (draft: PrivateGmailDraft): Promise<void> => {
    if (sendingRef.current || !composer || (composer === 'reply' && !replyPreview)) return;
    const requestId = sendRequest.current ?? (sendRequest.current = crypto.randomUUID());
    const mode = composer;
    const thread = selected;
    sendingRef.current = true; setSending(true); onSendingChange(true); setSendError('');
    try {
      const result = await workspaceFetch<{ status: string }>('/api/gmail/private/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId, mode,
          ...(mode === 'reply' ? { replyPreview } : { to: draft.to, subject: draft.subject }),
          body: draft.body,
          ...(draft.bodyDocument ? { bodyDocument: draft.bodyDocument } : {}),
          ...(draft.template ? { sales_template: draft.template, ...(draft.template.email_design ? { emailDesign: draft.template.email_design } : {}) } : {}),
        }),
      });
      if (result.status !== 'sent') throw new Error('Gmail acceptance could not be confirmed. Check Gmail Sent before retrying.');
      setComposer(null); handleDraftDirtyChange(false); sendRequest.current = null;
      if (mode === 'reply' && thread) await open(thread, true);
      setNotice('Sent through your Gmail account.');
    } catch (failure) {
      setSendError(failure instanceof Error ? failure.message : 'Email could not be sent. Check Gmail Sent before retrying.');
    } finally { sendingRef.current = false; setSending(false); onSendingChange(false); }
  };

  return <section aria-label="Private Gmail inbox" className="flex h-[calc(100dvh-13rem)] min-h-0 flex-col overflow-hidden rounded border border-cui-border bg-cui-panel shadow-card">
    {error ? <div role="alert" className="border-b border-cui-border p-3 text-sm text-cui-danger">{error} <Link href="/account?tab=integrations" className="underline">Gmail settings</Link></div> : null}
    {notice ? <p role="status" className="border-b border-cui-border p-3 text-sm">{notice}</p> : null}
    <div className="flex min-h-0 flex-1">
      <div className={`${selected || composer === 'new' ? 'hidden xl:flex' : 'flex'} w-full shrink-0 flex-col border-r border-cui-border xl:w-80`}>
        {canSend && page ? <div className="px-3 pt-3"><button type="button" className="crm-button-primary" disabled={sending} onClick={() => {
          if (composer && !discardDraft()) return;
          threadRequest.current++; setSelected(null); setMessages([]); setComposer('new'); setNotice(''); setError(''); setSendError(''); sendRequest.current = null;
        }}><PenLine size={16} aria-hidden="true" /> New email</button></div> : null}
        <form className="flex gap-2 p-3" onSubmit={(event) => {
          event.preventDefault(); if (composer && !discardDraft()) return;
          setComposer(null); setQuery(search); setTokens(['']); setSelected(null); threadRequest.current++; void load('', search);
        }}>
          <div className="relative min-w-0 flex-1">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-cui-muted" />
            <input className="crm-input w-full pl-9" aria-label="Search Gmail" placeholder="Search Gmail" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <button className="crm-button" disabled={loading}>Search</button>
        </form>
        <div className="crm-tabs" role="tablist" aria-label="Gmail messages">
          <button type="button" className="crm-tab" role="tab" aria-selected={category === 'contacts'}
            onClick={() => { if (composer && !discardDraft()) return; setComposer(null); setCategory('contacts'); setSelected(null); threadRequest.current++; }}>Contacts</button>
          <button type="button" className="crm-tab" role="tab" aria-selected={category === 'other'}
            onClick={() => { if (composer && !discardDraft()) return; setComposer(null); setCategory('other'); setSelected(null); threadRequest.current++; }}>Other</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? <p className="p-3 text-sm">Loading Gmail…</p> : null}
          {!loading && page && !page.threads.some((item) => item.isContact === (category === 'contacts')) ? <p className="p-3 text-sm text-cui-muted">No {category} messages on this page.</p> : null}
          {!loading && page?.threads.filter((item) => item.isContact === (category === 'contacts')).map((thread) => <button key={thread.id} type="button" onClick={() => void open(thread)}
            aria-current={selected?.id === thread.id ? 'true' : undefined}
            className={`block w-full border-b border-cui-border/60 px-4 py-3 text-left hover:bg-cui-light ${selected?.id === thread.id ? 'bg-cui-primary/10' : ''}`}>
            <span className="flex min-w-0 items-center gap-2">
              <span className={`min-w-0 flex-1 truncate text-sm ${thread.unread ? 'font-bold' : 'font-medium'}`}>{thread.from || 'Unknown sender'}</span>
              {thread.unread ? <span className="text-xs font-semibold text-cui-primary-strong">Unread</span> : null}
              <span className="shrink-0 text-xs text-cui-muted">{new Date(thread.date).toLocaleDateString()}</span>
            </span>
            <span className={`mt-1 block truncate text-sm ${thread.unread ? 'font-semibold' : ''}`}>{thread.subject || '(No subject)'}</span>
            {thread.snippet ? <span className="mt-1 block truncate text-xs text-cui-muted">{thread.snippet}</span> : null}
          </button>)}
        </div>
        <div className="flex justify-between border-t border-cui-border p-2">
          <button type="button" className="crm-button" disabled={loading || tokens.length === 1} onClick={() => {
            if (composer && !discardDraft()) return;
            const previous = tokens.slice(0, -1); setTokens(previous); setSelected(null); threadRequest.current++; void load(previous[previous.length - 1]!, query);
            setComposer(null);
          }}>Previous</button>
          <button type="button" className="crm-button" disabled={loading || !page?.nextPageToken} onClick={() => {
            if (!page?.nextPageToken) return;
            if (composer && !discardDraft()) return;
            const next = page.nextPageToken; setTokens([...tokens, next]);
            setSelected(null); threadRequest.current++; void load(next, query);
            setComposer(null);
          }}>Next</button>
        </div>
      </div>
      <div className={`${selected || composer === 'new' ? 'flex' : 'hidden xl:flex'} min-w-0 flex-1 flex-col`}>
        {composer === 'new' && page ? <>
          <div className="flex items-center border-b border-cui-border p-3 xl:hidden">
            <button type="button" className="crm-button" disabled={sending} onClick={() => { if (discardDraft()) setComposer(null); }}><ArrowLeft size={16} aria-hidden="true" /> Back</button>
          </div>
          <div className="min-h-0 flex-1" />
          <PrivateGmailComposer from={page.email} sending={sending} error={sendError} onSend={(draft) => void send(draft)}
            onClose={() => { if (discardDraft()) { setComposer(null); sendRequest.current = null; } }} onDirtyChange={handleDraftDirtyChange} />
        </> : !selected ? <div className="m-auto flex flex-col items-center gap-2 text-sm text-cui-muted"><Inbox size={28} aria-hidden="true" /><p>Select a Gmail conversation.</p></div> : <>
          <div className="flex flex-wrap items-center gap-2 border-b border-cui-border p-3">
            <button type="button" className="crm-button xl:hidden" disabled={sending} onClick={() => { if (composer && !discardDraft()) return; setComposer(null); threadRequest.current++; setSelected(null); }}><ArrowLeft size={16} aria-hidden="true" /> Back</button>
            {canSend && replyPreview && !composer ? <button type="button" className="crm-button-primary" onClick={() => { setComposer('reply'); setSendError(''); sendRequest.current = null; }}>
              <Reply size={16} aria-hidden="true" /> Reply
            </button> : null}
            <button type="button" className="crm-button" disabled={sending} aria-expanded={linkOpen} onClick={() => setLinkOpen(!linkOpen)}><Link2 size={16} aria-hidden="true" /> Link to record</button>
            <a className="crm-button" href={`https://mail.google.com/mail/u/${encodeURIComponent(page?.email ?? '')}/#inbox/${encodeURIComponent(selected.id)}`} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true" /> Open in Gmail</a>
          </div>
          {canSend && !threadLoading && !replyPreview && replyUnavailable ? <p className="border-b border-cui-border px-3 py-2 text-xs text-cui-muted">{replyUnavailable} Open in Gmail to reply.</p> : null}
          {linkOpen ? <div className="space-y-2 border-b border-cui-border bg-cui-light p-3">
            <div className="flex items-center justify-between"><strong className="text-sm">Link conversation</strong>
              <button type="button" aria-label="Close link panel" onClick={() => setLinkOpen(false)}><X size={18} /></button></div>
            <p className="text-xs text-cui-muted">{page?.sharedSync
              ? 'Linking shares current messages. This mailbox also has shared CRM sync enabled.'
              : 'Linking shares the current messages with the CRM record. New messages remain private until linked.'}</p>
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void findContacts(); }}>
              <input className="crm-input min-w-0 flex-1" aria-label="Find a lead or account" placeholder="Find a lead or account" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} />
              <button className="crm-button" disabled={contactSearch.trim().length < 2 || busy || sending}>Find</button>
            </form>
            {contacts.length ? <select aria-label="Record to link" className="crm-input" value={chosen ? `${chosen.kind}:${chosen.id}` : ''}
              onChange={(event) => setChosen(contacts.find((item) => `${item.kind}:${item.id}` === event.target.value) ?? null)}>
              <option value="">Choose a record</option>
              {contacts.map((item) => <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>{item.name} · {item.kind} {item.email ? `· ${item.email}` : ''}</option>)}
            </select> : null}
            <button type="button" className="crm-button-primary" disabled={!chosen || busy || sending || threadLoading || !messages.length} onClick={() => void link()}>
              {busy ? 'Linking…' : 'Link to record'}
            </button>
          </div> : null}
          <div className="border-b border-cui-border bg-slate-900 px-4 py-2 text-white">
            <h2 className="break-words text-sm font-semibold">{selected.subject || '(No subject)'}</h2>
          </div>
          <ConversationHistory key={`history:${selected.id}`} revision={messages.map((message) => message.id).join('|')}>
              {threadLoading ? <p role="status" className="text-sm">Loading conversation…</p> : null}
              {messages.map((message, index) => <ConversationMessage key={message.id} message={message} initiallyOpen={index === messages.length - 1} />)}
          </ConversationHistory>
          {composer === 'reply' && replyPreview && page ? <PrivateGmailComposer key={`reply:${selected.id}`} from={page.email} recipient={replyPreview.to} replySubject={replyPreview.subject}
            sending={sending} error={sendError} onSend={(draft) => void send(draft)}
            onClose={() => { if (discardDraft()) { setComposer(null); sendRequest.current = null; } }} onDirtyChange={handleDraftDirtyChange} /> : null}
        </>}
      </div>
    </div>
  </section>;
}
