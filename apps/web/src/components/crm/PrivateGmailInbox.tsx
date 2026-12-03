'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { workspaceFetch } from '../../lib/workspace-fetch';

type Thread = { id: string; from: string; subject: string; date: string; isContact: boolean };
type Message = { id: string; from: string; to: string; subject: string; date: string; text: string; attachments: Array<{ name: string }> };
type Contact = { kind: 'lead' | 'client'; id: string; name: string; email: string | null };
type Page = { email: string; sharedSync: boolean; threads: Thread[]; nextPageToken: string | null };

export default function PrivateGmailInbox(): JSX.Element {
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

  const open = async (thread: Thread): Promise<void> => {
    const serial = ++threadRequest.current;
    contactRequest.current++;
    setSelected(thread); setMessages([]); setContacts([]); setChosen(null); setContactSearch('');
    setNotice(''); setError(''); setThreadLoading(true);
    try {
      const result = await workspaceFetch<{ messages: Message[] }>(`/api/gmail/private?${new URLSearchParams({ thread: thread.id })}`);
      if (serial === threadRequest.current) setMessages(result.messages);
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

  return <section aria-label="Private Gmail inbox" className="flex h-[calc(100dvh-13rem)] min-h-[30rem] flex-col overflow-hidden rounded border border-cui-border bg-cui-panel shadow-card">
    {error ? <div role="alert" className="border-b border-cui-border p-3 text-sm text-cui-danger">{error} <Link href="/account?tab=integrations" className="underline">Gmail settings</Link></div> : null}
    {notice ? <p role="status" className="border-b border-cui-border p-3 text-sm">{notice}</p> : null}
    <div className="flex min-h-0 flex-1">
      <div className={`${selected ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-cui-border md:w-80`}>
        <form className="flex gap-2 border-b border-cui-border p-2" onSubmit={(event) => {
          event.preventDefault(); setQuery(search); setTokens(['']); setSelected(null); threadRequest.current++; void load('', search);
        }}>
          <input className="crm-input min-w-0 flex-1" aria-label="Search Gmail" value={search} onChange={(event) => setSearch(event.target.value)} />
          <button className="crm-button" disabled={loading}>Search</button>
        </form>
        <div className="crm-tabs" role="tablist" aria-label="Gmail messages">
          <button type="button" className="crm-tab" role="tab" aria-selected={category === 'contacts'}
            onClick={() => { setCategory('contacts'); setSelected(null); threadRequest.current++; }}>Contacts</button>
          <button type="button" className="crm-tab" role="tab" aria-selected={category === 'other'}
            onClick={() => { setCategory('other'); setSelected(null); threadRequest.current++; }}>Other</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? <p className="p-3 text-sm">Loading Gmail…</p> : null}
          {!loading && page && !page.threads.some((item) => item.isContact === (category === 'contacts')) ? <p className="p-3 text-sm text-cui-muted">No {category} messages on this page.</p> : null}
          {page?.threads.filter((item) => item.isContact === (category === 'contacts')).map((thread) => <button key={thread.id} type="button" onClick={() => void open(thread)}
            className={`block w-full border-b border-cui-border p-3 text-left hover:bg-cui-light ${selected?.id === thread.id ? 'bg-cui-light' : ''}`}>
            <span className="block truncate text-sm font-semibold">{thread.from || 'Unknown sender'}</span>
            <span className="block truncate text-xs">{thread.subject || '(No subject)'}</span>
            <span className="text-xs text-cui-muted">{new Date(thread.date).toLocaleString()}</span>
          </button>)}
        </div>
        <div className="flex justify-between border-t border-cui-border p-2">
          <button type="button" className="crm-button" disabled={loading || tokens.length === 1} onClick={() => {
            const previous = tokens.slice(0, -1); setTokens(previous); setSelected(null); threadRequest.current++; void load(previous[previous.length - 1]!, query);
          }}>Previous</button>
          <button type="button" className="crm-button" disabled={loading || !page?.nextPageToken} onClick={() => {
            if (!page?.nextPageToken) return; const next = page.nextPageToken; setTokens([...tokens, next]);
            setSelected(null); threadRequest.current++; void load(next, query);
          }}>Next</button>
        </div>
      </div>
      <div className={`${selected ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {!selected ? <p className="m-auto text-sm text-cui-muted">Select a Gmail conversation.</p> : <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cui-border p-3">
            <button type="button" className="crm-button md:hidden" onClick={() => { threadRequest.current++; setSelected(null); }}>Back</button>
            <strong className="truncate text-sm">{selected.subject || '(No subject)'}</strong>
            <a className="crm-button" href={`https://mail.google.com/mail/u/${encodeURIComponent(page?.email ?? '')}/#inbox/${encodeURIComponent(selected.id)}`} target="_blank" rel="noreferrer">Open in Gmail</a>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {threadLoading ? <p className="text-sm">Loading conversation…</p> : null}
            {messages.map((message) => <article key={message.id} className="rounded border border-cui-border p-3">
              <p className="text-sm font-semibold">{message.from}</p>
              <p className="text-xs text-cui-muted">{new Date(message.date).toLocaleString()} · To: {message.to}</p>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{message.text}</p>
              {message.attachments.length ? <p className="mt-2 text-xs text-cui-muted">Attachments: {message.attachments.map((item) => item.name).join(', ')}. Open in Gmail.</p> : null}
            </article>)}
          </div>
          <div className="space-y-2 border-t border-cui-border p-3">
            <p className="text-xs text-cui-muted">{page?.sharedSync
              ? 'Linking shares current messages. This mailbox also has shared CRM sync enabled.'
              : 'Linking shares the current messages with the CRM record. New messages remain private until linked.'}</p>
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void findContacts(); }}>
              <input className="crm-input min-w-0 flex-1" aria-label="Find a lead or account" placeholder="Find a lead or account" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} />
              <button className="crm-button" disabled={contactSearch.trim().length < 2 || busy}>Find</button>
            </form>
            {contacts.length ? <select aria-label="Record to link" className="crm-input" value={chosen ? `${chosen.kind}:${chosen.id}` : ''}
              onChange={(event) => setChosen(contacts.find((item) => `${item.kind}:${item.id}` === event.target.value) ?? null)}>
              <option value="">Choose a record</option>
              {contacts.map((item) => <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>{item.name} · {item.kind} {item.email ? `· ${item.email}` : ''}</option>)}
            </select> : null}
            <button type="button" className="crm-button-primary" disabled={!chosen || busy || threadLoading || !messages.length} onClick={() => void link()}>
              {busy ? 'Linking…' : 'Link to record'}
            </button>
          </div>
        </>}
      </div>
    </div>
  </section>;
}
