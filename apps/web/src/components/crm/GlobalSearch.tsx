'use client';

import Link from 'next/link';
import type { Route } from 'next';
import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

type SearchKind = 'client' | 'lead' | 'policy' | 'claim' | 'task' | 'document';

interface SearchResult {
  id: string;
  kind: SearchKind;
  title: string;
  detail: string;
  href: string;
  occurredAt: string | null;
}

const kindLabels: Record<SearchKind, string> = {
  client: 'Client',
  lead: 'Lead',
  policy: 'Policy',
  claim: 'Claim',
  task: 'Task',
  document: 'Document',
};

export default function GlobalSearch(): JSX.Element {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        const target = event.target;
        if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
        event.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const query = term.trim();
    if (query.length < 2) {
      setResults([]);
      setError('');
      setLoading(false);
      return;
    }

    setResults([]);
    setError('');
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/search?q=${encodeURIComponent(query)}`, { cache: 'no-store', signal: controller.signal })
        .then(async (response) => {
          const payload = await response.json() as { results?: SearchResult[]; message?: string };
          if (!response.ok) throw new Error(payload.message || 'Search could not be completed.');
          setResults(payload.results ?? []);
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted) return;
          setResults([]);
          setError(failure instanceof Error ? failure.message : 'Search could not be completed.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, term]);

  const close = (): void => {
    setOpen(false);
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search CRM"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Search CRM (Ctrl+K)"
        className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-cui-border bg-white px-2.5 text-sm text-cui-muted transition hover:border-cui-primary hover:text-cui-text sm:px-3"
      >
        <Search className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Search</span>
        <kbd className="hidden rounded border border-cui-border bg-cui-light px-1 text-[10px] sm:inline">Ctrl K</kbd>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-[100] flex items-start justify-center bg-slate-950/40 px-3 pt-[12vh] sm:px-6"
          onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
        >
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Search the CRM"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                close();
                return;
              }
              if (event.key !== 'Tab') return;
              const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
                'input:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
              );
              if (!focusable?.length) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }}
            className="w-full max-w-2xl overflow-hidden rounded-xl border border-cui-border bg-cui-panel shadow-panel"
          >
            <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
              <h2 className="text-lg font-bold text-cui-text">Search</h2>
              <button type="button" onClick={close} aria-label="Close search" className="rounded p-1.5 text-cui-muted hover:bg-cui-light hover:text-cui-text">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="px-4 pt-3 sm:px-5">
              <div className="flex items-center gap-3 rounded-lg border border-cui-border bg-cui-panel px-3 focus-within:border-cui-primary focus-within:ring-2 focus-within:ring-cui-primary/20">
                <Search className="h-4 w-4 shrink-0 text-cui-muted" aria-hidden="true" />
                <input
                  ref={inputRef}
                  type="search"
                  value={term}
                  onChange={(event) => setTerm(event.target.value)}
                  placeholder="Search clients, policies, and more"
                  aria-label="Search clients, leads, policies, claims, tasks, and documents"
                  className="h-11 min-w-0 flex-1 bg-transparent text-sm text-cui-text outline-none placeholder:text-cui-muted"
                />
              </div>
            </div>
            <div className="max-h-[55vh] overflow-y-auto px-4 pb-4 pt-3 sm:px-5 sm:pb-5" aria-live="polite">
              {term.trim().length < 2 ? <p className="py-3 text-sm text-cui-muted">Enter at least 2 characters.</p> : null}
              {loading ? <p role="status" className="py-3 text-sm text-cui-muted">Searching records...</p> : null}
              {error ? <p role="alert" className="py-3 text-sm text-cui-danger">{error}</p> : null}
              {!loading && !error && term.trim().length >= 2 && results.length === 0
                ? <p className="py-3 text-sm text-cui-muted">No matching records.</p> : null}
              {!loading && results.length > 0 ? <p className="mb-1 text-xs font-semibold text-cui-muted">Results</p> : null}
              {!loading ? results.map((result) => (
                <Link
                  key={`${result.kind}:${result.id}`}
                  href={result.href as Route}
                  onClick={close}
                  className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 transition hover:bg-cui-light focus-visible:bg-cui-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cui-primary"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-cui-text">{result.title}</span>
                    <span className="block truncate text-xs text-cui-muted">{result.detail}</span>
                  </span>
                  <span className="shrink-0 rounded bg-cui-primary/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-cui-primary-strong">
                    {kindLabels[result.kind]}
                  </span>
                </Link>
              )) : null}
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
