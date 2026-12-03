'use client';

import { forwardRef, useRef, useState, type ChangeEvent } from 'react';
import { FileUp } from 'lucide-react';

function accepts(file: File, accept?: string): boolean {
  if (!accept) return true;
  return accept.split(',').some((part) => {
    const rule = part.trim().toLowerCase();
    return rule.startsWith('.') ? file.name.toLowerCase().endsWith(rule)
      : rule.endsWith('/*') ? file.type.toLowerCase().startsWith(rule.slice(0, -1))
        : file.type.toLowerCase() === rule;
  });
}

const FileDropZone = forwardRef<HTMLInputElement, {
  label: string; accept?: string; multiple?: boolean; disabled?: boolean; required?: boolean;
  capture?: boolean | 'user' | 'environment'; hint?: string; className?: string;
  onFiles: (files: File[]) => void; resetAfterSelection?: boolean; selectedNames?: string[]; dark?: boolean;
}>((props, forwardedRef) => {
  const { label, accept, multiple, disabled, required, capture, hint, className = '', onFiles, resetAfterSelection = false, selectedNames, dark = false } = props;
  const input = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [names, setNames] = useState<string[]>([]);
  const select = (files: File[]): boolean => {
    if (!files.length) return false;
    if ((!multiple && files.length !== 1) || files.some((file) => !accepts(file, accept))) {
      setError(!multiple && files.length !== 1 ? 'Choose one file.' : 'Choose a supported file type.');
      return false;
    }
    setError(''); setNames(files.map((file) => file.name)); onFiles(files); return true;
  };
  return <div className={className}>
    <label className={`flex min-h-28 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center text-sm transition focus-within:ring-2 focus-within:ring-cui-primary ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:border-cui-primary'} ${dragging ? 'border-cui-primary bg-cui-primary/10' : dark ? 'border-white/30 bg-slate-950/30 text-slate-100' : 'border-cui-border bg-cui-panel'}`}
      onDragOver={(event) => { event.preventDefault(); if (!disabled && !input.current?.matches(':disabled')) setDragging(true); }}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
      onDrop={(event) => {
        event.preventDefault(); setDragging(false);
        if (disabled || !input.current || input.current.matches(':disabled')) return;
        const files = Array.from(event.dataTransfer.files);
        if (select(files) && !resetAfterSelection) input.current.files = event.dataTransfer.files;
      }}>
      <FileUp className="h-6 w-6 text-cui-primary-strong" aria-hidden="true" />
      <span className="font-semibold">{label}: drop {multiple ? 'files' : 'a file'} or click to browse</span>
      {(selectedNames ?? names).length ? <span className={`max-w-full break-all text-xs ${dark ? 'text-slate-300' : 'text-cui-muted'}`}>{(selectedNames ?? names).join(', ')}</span> : null}
      {hint ? <span className={`text-xs ${dark ? 'text-slate-300' : 'text-cui-muted'}`}>{hint}</span> : null}
      <input ref={(element) => { input.current = element; if (typeof forwardedRef === 'function') forwardedRef(element); else if (forwardedRef) forwardedRef.current = element; }}
        type="file" aria-label={label} accept={accept} multiple={multiple} disabled={disabled} required={required} capture={capture}
        className="sr-only" onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const files = Array.from(event.currentTarget.files ?? []);
          if (files.length && !select(files) && !resetAfterSelection) {
            event.currentTarget.value = ''; setNames([]); onFiles([]);
          }
          if (resetAfterSelection) event.currentTarget.value = '';
        }} />
    </label>
    {error ? <p role="alert" className="mt-1 text-xs text-cui-danger">{error}</p> : null}
  </div>;
});
FileDropZone.displayName = 'FileDropZone';
export default FileDropZone;
