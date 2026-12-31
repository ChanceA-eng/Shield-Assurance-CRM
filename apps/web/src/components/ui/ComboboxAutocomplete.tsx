'use client';

import { Check, ChevronDown, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

export interface ComboboxOption {
  value: string;
  label: string;
  keywords?: string;
}

export default function ComboboxAutocomplete({ label, value, options, onChange, disabled, placeholder, required, loading = false, allowCustom = false, className = '' }: {
  label: string;
  value: string;
  options: readonly ComboboxOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
  loading?: boolean;
  allowCustom?: boolean;
  className?: string;
}): JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const selected = options.find((item) => item.value === value);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = options.filter((item) => {
    const searchable = `${item.label} ${item.keywords ?? ''}`.toLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
  useEffect(() => {
    if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, id]);
  const choose = (next: string): void => {
    onChange(next);
    setOpen(false);
    setQuery('');
    setActive(0);
  };
  return <div className={`relative min-w-0 ${className}`}>
    <label htmlFor={id} className="block text-xs font-semibold text-cui-muted">
      {label}{required ? <span className="text-cui-danger"> *</span> : null}
    </label>
    <div className="mt-1 flex rounded border border-cui-border bg-white focus-within:border-cui-primary">
      <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open && matches[active] ? `${id}-option-${active}` : undefined}
        disabled={disabled} required={required} placeholder={placeholder ?? 'Type to search'} value={open ? query : selected?.label ?? value}
        className="min-w-0 flex-1 rounded bg-transparent px-3 py-2 text-sm text-cui-text outline-none disabled:bg-cui-light"
        onFocus={() => { setQuery(selected?.label ?? value); setOpen(true); setActive(0); }}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next); setActive(0); setOpen(true);
          if (allowCustom) onChange(next);
        }}
        onBlur={() => { if (!allowCustom && query && !selected) choose(''); else setOpen(false); }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); setOpen(false); setQuery(''); }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); setOpen(true);
            setActive((current) => Math.max(0, Math.min(matches.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1))));
          }
          if (event.key === 'Enter' && open) {
            event.preventDefault();
            if (matches[active]) choose(matches[active].value);
            else if (allowCustom && query.trim()) choose(query.trim());
          }
        }} />
      {value ? <button type="button" disabled={disabled} aria-label={`Clear ${label}`} className="px-2 text-cui-muted hover:text-cui-text"
        onMouseDown={(event) => event.preventDefault()} onClick={() => choose('')}><X className="h-3.5 w-3.5" /></button> : null}
      <button type="button" disabled={disabled} aria-label={`Choose ${label}`} className="px-2 text-cui-muted"
        onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen((current) => !current); setQuery(''); setActive(0); }}>
        <ChevronDown className="h-4 w-4" />
      </button>
    </div>
    {open && !disabled ? <div className="absolute z-40 mt-1 max-h-64 w-full overflow-auto rounded border border-cui-border bg-white shadow-lg">
      {loading ? <p role="status" className="px-3 py-2 text-sm text-cui-muted">Loading choices...</p> : <>
        <ul id={`${id}-list`} role="listbox" aria-label={label}>
          {matches.map((item, index) => <li key={item.value} id={`${id}-option-${index}`} role="option"
            aria-selected={item.value === value} className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm ${index === active ? 'bg-cui-light' : ''}`}
            onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item.value)}>
            <span>{item.label}</span>{item.value === value ? <Check className="h-3.5 w-3.5 text-cui-primary" /> : null}
          </li>)}
        </ul>
        {!matches.length ? <p className="px-3 py-2 text-sm text-cui-muted">{allowCustom ? `Use “${query.trim()}”` : 'No matching choices.'}</p> : null}
      </>}
    </div> : null}
  </div>;
}
