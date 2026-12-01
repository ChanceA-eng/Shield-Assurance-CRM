'use client';

import { useCallback, useEffect, useState } from 'react';
import { workspaceFetch } from '../../lib/workspace-fetch';

interface LeadTag { id: string; tag: string }

export default function LeadTags({ leadId }: { leadId: string }): JSX.Element {
  const [tags, setTags] = useState<LeadTag[]>([]);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const url = `/api/leads/${encodeURIComponent(leadId)}/tags`;
  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setTags(await workspaceFetch<LeadTag[]>(url, { signal }));
    setError('');
  }, [url]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Tags could not load.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [load]);
  const change = async (method: 'POST' | 'DELETE', body: object): Promise<void> => {
    setBusy(true); setError('');
    try {
      await workspaceFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setValue('');
      await load();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Tag could not be saved.'); }
    finally { setBusy(false); }
  };
  return <section aria-label="Lead tags" className="space-y-2 rounded border border-cui-border p-3">
    <h3 className="text-sm font-semibold">Tags</h3>
    {loading ? <p className="text-xs text-cui-muted">Loading tags...</p> : tags.length ? <ul className="flex flex-wrap gap-2">{tags.map((tag) => <li key={tag.id} className="flex items-center gap-1 rounded bg-cui-body/40 px-2 py-1 text-sm">
      {tag.tag}<button type="button" disabled={busy} aria-label={`Remove ${tag.tag}`} onClick={() => void change('DELETE', { id: tag.id })}>×</button>
    </li>)}</ul> : !error ? <p className="text-xs text-cui-muted">No tags</p> : null}
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (value.trim()) void change('POST', { tag: value }); }}>
      <label className="sr-only" htmlFor={`lead-tag-${leadId}`}>New tag</label>
      <input id={`lead-tag-${leadId}`} className="crm-input h-9" maxLength={100} value={value}
        onChange={(event) => setValue(event.target.value)} />
      <button className="rounded border border-cui-border px-3 text-sm font-semibold" type="submit" disabled={busy || !value.trim()}>Add</button>
    </form>
    {error ? <p role="alert" className="text-sm text-cui-danger">{error} <button type="button" className="underline" onClick={() => void load().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Tags could not load.'))}>Retry</button></p> : null}
  </section>;
}
