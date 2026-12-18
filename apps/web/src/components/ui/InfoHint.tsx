'use client';

import { useEffect, useId, useRef, useState } from 'react';

export default function InfoHint({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number }>({ left: 8 });
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const place = (): void => {
      const rect = button.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(256, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      setPosition(window.innerHeight - rect.bottom < 160
        ? { left, bottom: window.innerHeight - rect.top + 4 }
        : { left, top: rect.bottom + 4 });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);
  return <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
    <button ref={button} type="button" aria-label={label} aria-describedby={open ? id : undefined} aria-expanded={open}
      className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-cui-border text-xs font-bold text-cui-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary"
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}
      onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}>!</button>
    {open ? <span id={id} role="tooltip" style={position} className="fixed z-50 max-h-[50vh] w-64 max-w-[calc(100vw-1rem)] overflow-auto rounded border border-cui-border bg-cui-panel p-3 text-left text-xs font-normal text-cui-text shadow-lg">{children}</span> : null}
  </span>;
}
