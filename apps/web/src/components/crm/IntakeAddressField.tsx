'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';

interface Address { street: string; city: string; state: string; zip: string }
interface Suggestion { id: string; label: string }

export default function IntakeAddressField({ label, value, onChange, onSelect, required }: {
  label: string; value: string; onChange: (value: string) => void; onSelect: (address: Address) => void; required?: boolean;
}): JSX.Element {
  const id = useId();
  const token = useRef<string>('');
  const sequence = useRef(0);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const serial = ++sequence.current;
    setSuggestions([]); setError('');
    if (query.trim().length < 4) { setLoading(false); return; }
    if (!token.current) token.current = crypto.randomUUID();
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetch('/api/leads/intake/address', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'suggest', input: query, sessionToken: token.current }), signal: controller.signal })
        .then(async (response) => {
          const result: { suggestions?: Suggestion[]; message?: string } = await response.json();
          if (!response.ok) throw new Error(result.message || 'Address lookup failed. Enter it manually.');
          if (serial === sequence.current) { setSuggestions(result.suggestions ?? []); setActive(0); }
        }).catch((failure: unknown) => {
          if (!controller.signal.aborted && serial === sequence.current) setError(failure instanceof Error ? failure.message : 'Address lookup failed. Enter it manually.');
        }).finally(() => { if (!controller.signal.aborted && serial === sequence.current) setLoading(false); });
    }, 700);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  async function choose(item: Suggestion): Promise<void> {
    const serial = ++sequence.current;
    setOpen(false); setSuggestions([]); setError('');
    try {
      const response = await fetch('/api/leads/intake/address', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'details', placeId: item.id, sessionToken: token.current }) });
      const result: Address & { message?: string } = await response.json();
      if (!response.ok) throw new Error(result.message || 'Address lookup failed. Enter it manually.');
      if (serial !== sequence.current) return;
      token.current = '';
      onSelect(result);
      setQuery('');
    } catch (failure) {
      if (serial === sequence.current) setError(failure instanceof Error ? failure.message : 'Address lookup failed. Enter it manually.');
    }
  }
  return <div className="relative sm:col-span-2">
    <label htmlFor={id} className="block text-xs font-semibold text-cui-muted">{label}{required ? ' *' : ''}</label>
    <div className="relative">
    <input id={id} role="combobox" aria-autocomplete="list" aria-busy={loading} aria-expanded={open && suggestions.length > 0}
      aria-controls={`${id}-list`} aria-activedescendant={open && suggestions[active] ? `${id}-${active}` : undefined}
      autoComplete="off" className="crm-input mt-1" value={value} required={required}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onChange={(event) => { sequence.current += 1; setQuery(event.target.value); onChange(event.target.value); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && suggestions.length) {
          event.preventDefault(); setOpen(true);
          setActive((current) => Math.max(0, Math.min(suggestions.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1))));
        }
        if (event.key === 'Enter' && open && suggestions[active]) { event.preventDefault(); void choose(suggestions[active]); }
      }} />
      {loading ? <Loader2 aria-label="Loading address suggestions" className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-cui-muted" /> : value ? (
        <button type="button" aria-label={`Clear ${label}`} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-cui-muted hover:text-cui-text"
          onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange(''); setQuery(''); setSuggestions([]); }}>
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
    {open && suggestions.length ? <div className="absolute z-40 mt-1 w-full rounded border border-cui-border bg-white shadow-lg">
      <ul id={`${id}-list`} role="listbox" aria-label="Address suggestions">
        {suggestions.map((item, index) => <li id={`${id}-${index}`} key={item.id} role="option" aria-selected={index === active}
          className={`cursor-pointer px-3 py-2 text-sm ${index === active ? 'bg-cui-light' : ''}`}
          onMouseDown={(event) => event.preventDefault()} onClick={() => void choose(item)}>{item.label}</li>)}
      </ul>
      <div translate="no" className="px-3 py-2 text-right text-xs font-normal text-[#5e5e5e]">Google Maps</div>
    </div> : null}
    {open && query.trim().length >= 4 && !loading && !suggestions.length && !error ? (
      <div className="absolute z-40 mt-1 w-full rounded border border-cui-border bg-white px-3 py-2 text-sm text-cui-muted shadow-lg">
        No matching addresses. Keep typing or enter it manually.
      </div>
    ) : null}
    {error ? <p role="status" className="mt-1 text-xs text-cui-danger">{error}</p> : null}
  </div>;
}
