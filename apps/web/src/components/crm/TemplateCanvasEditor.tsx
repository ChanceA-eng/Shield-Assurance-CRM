'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, ChevronsDownUp, ChevronsLeftRight, ChevronsRightLeft, ChevronsUpDown, Copy, Share2, GripVertical, Image, LayoutGrid, Minus, Monitor, MoreHorizontal, MousePointer2, PenLine, Redo2, Smartphone, Space, Trash2, Type, Undo2 } from 'lucide-react';
import { DEFAULT_EMAIL_DESIGN, SOCIAL_NETWORKS, documentFromText, emailBlockPadding, emailDocumentHtml, hasSignatureRow, renderSalesTemplate, type EmailBlock, type EmailDesign, type EmailDocument, type EmailRow, type SalesTemplate, type SocialLink, type SocialNetwork } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { initialEmailRows, newEmailBlock } from './EmailBlockWorkspace';
import { emailDesignRows } from './EmailDesignEditor';
import EmailDesignPreview from './EmailDesignPreview';
import EmailImageUpload from './EmailImageUpload';
import EmailTextEditor from './EmailTextEditor';

type BlockType = Exclude<EmailBlock['type'], 'body'>;
type FixedBlock = 'brand' | 'heading' | 'image' | 'button' | 'body';
type LayoutHistory = { design: EmailDesign | undefined; body?: string };
type LiveSize = { id: string; width?: number; height?: number; space?: number; padTop?: number };
const RESIZE_HANDLES = [
  { mode: 'n', label: 'Drag to move up or down', className: 'inset-x-3 -top-1 h-2 cursor-ns-resize' },
  { mode: 's', label: 'Drag to change height', className: 'inset-x-3 -bottom-1 h-2 cursor-ns-resize' },
  { mode: 'e', label: 'Drag to change width from the right', className: 'inset-y-3 -right-1 w-2 cursor-ew-resize' },
  { mode: 'w', label: 'Drag to change width from the left', className: 'inset-y-3 -left-1 w-2 cursor-ew-resize' },
  { mode: 'ne', label: 'Drag top right corner', className: '-right-1 -top-1 h-3 w-3 cursor-nesw-resize' },
  { mode: 'nw', label: 'Drag top left corner', className: '-left-1 -top-1 h-3 w-3 cursor-nwse-resize' },
  { mode: 'se', label: 'Drag bottom right corner', className: '-bottom-1 -right-1 h-3 w-3 cursor-nwse-resize' },
  { mode: 'sw', label: 'Drag bottom left corner', className: '-bottom-1 -left-1 h-3 w-3 cursor-nesw-resize' },
] as const;
const snap = (value: number, step: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(value / step) * step));
const blocks: Array<{ type: BlockType; label: string; icon: typeof Type }> = [
  { type: 'text', label: 'Text', icon: Type },
  { type: 'image', label: 'Image', icon: Image },
  { type: 'button', label: 'Button', icon: MousePointer2 },
  { type: 'social', label: 'Social icons', icon: Share2 },
  { type: 'divider', label: 'Divider', icon: Minus },
  { type: 'spacer', label: 'Spacer', icon: Space },
];

function BlockText({ block }: { block: EmailBlock }): JSX.Element | null {
  if (!block.document) return null;
  try { return <div className="break-words" dangerouslySetInnerHTML={{ __html: emailDocumentHtml(block.document) }} />; }
  catch (error) { return <p role="alert" className="text-sm text-cui-danger">{error instanceof Error ? error.message : 'Review this text.'}</p>; }
}

export default function TemplateCanvasEditor({ template, onChange, disabled, onUpload, settings, tags, channelControl, bodyRef, onBodySelection, signatureWorkspace = false }: {
  template: SalesTemplate;
  onChange: (template: SalesTemplate) => void;
  disabled: boolean;
  onUpload: (busy: boolean) => void;
  settings: ReactNode;
  tags: ReactNode;
  channelControl: ReactNode;
  bodyRef: (element: HTMLTextAreaElement | null) => void;
  onBodySelection: (element: HTMLTextAreaElement) => void;
  signatureWorkspace?: boolean;
}): JSX.Element {
  const [seedRows] = useState(initialEmailRows);
  const [panel, setPanel] = useState<'content' | 'settings'>('content');
  const [selectedBlock, setSelectedBlock] = useState<string | null>(null);
  const [fixedBlock, setFixedBlock] = useState<FixedBlock | null>(null);
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  const [targetColumn, setTargetColumn] = useState(0);
  const [preview, setPreview] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [smallView, setSmallView] = useState<'canvas' | 'tools'>('canvas');
  const [error, setError] = useState('');
  const [signatureBusy, setSignatureBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [liveSize, setLiveSize] = useState<LiveSize | null>(null);
  const [liveWidths, setLiveWidths] = useState<{ id: string; widths: number[] } | null>(null);
  const [history, setHistory] = useState<LayoutHistory[]>([]);
  const [future, setFuture] = useState<LayoutHistory[]>([]);
  const rows = template.email_design?.rows ?? seedRows;
  const design = template.email_design;
  const fixed = Boolean(design && !design.rows);
  const row = rows.find((item) => item.id === selectedRow) ?? rows[0];
  const columnIndex = Math.min(targetColumn, row.columns.length - 1);
  const blockLocation = rows.flatMap((item) => item.columns.flatMap((column, index) =>
    column.map((block, position) => ({ row: item, column: index, position, block })))).find((item) => item.block.id === selectedBlock);
  const current = useRef(template);
  const bodyElement = useRef<HTMLTextAreaElement | null>(null);
  current.current = template;

  useLayoutEffect(() => {
    const element = bodyElement.current;
    if (!element) return;
    const resize = (): void => {
      if (!element.clientWidth) return;
      element.style.height = 'auto';
      element.style.height = `${element.scrollHeight}px`;
    };
    resize();
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== width) { width = element.clientWidth; resize(); }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [template.email_body, mobile, preview, fixed, smallView, rows]);

  const changeRows = (next: EmailRow[], removeBody = false): void => {
    const value = current.current;
    setHistory((values) => [...values.slice(-29), { design: value.email_design, ...(removeBody ? { body: value.email_body } : {}) }]); setFuture([]);
    onChange({ ...value, ...(removeBody ? { email_body: '' } : {}), email_design: { ...(value.email_design ?? DEFAULT_EMAIL_DESIGN), rows: next } });
  };
  const undo = (): void => {
    const previous = history[history.length - 1];
    if (disabled || fixed || !previous) return;
    setFuture((values) => [{ design: current.current.email_design, ...(previous.body !== undefined ? { body: current.current.email_body } : {}) }, ...values]);
    onChange({ ...current.current, email_design: previous.design, ...(previous.body !== undefined ? { email_body: previous.body } : {}) });
    setHistory((values) => values.slice(0, -1)); setSelectedBlock(null);
  };
  const redo = (): void => {
    const next = future[0];
    if (disabled || fixed || !next) return;
    setHistory((values) => [...values, { design: current.current.email_design, ...(next.body !== undefined ? { body: current.current.email_body } : {}) }]);
    onChange({ ...current.current, email_design: next.design, ...(next.body !== undefined ? { email_body: next.body } : {}) });
    setFuture((values) => values.slice(1)); setSelectedBlock(null);
  };
  const historyKey = (event: React.KeyboardEvent): void => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    // Text fields keep their own native undo.
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) redo(); else undo();
  };
  const changeBlock = (patch: Partial<EmailBlock>): void => {
    if (!selectedBlock) return;
    changeRows(rows.map((item) => ({ ...item, columns: item.columns.map((column) =>
      column.map((block) => block.id === selectedBlock ? { ...block, ...patch } : block)) })));
  };
  const deleteBlock = (id: string): void => {
    const block = rows.flatMap((item) => item.columns.flat()).find((item) => item.id === id);
    if (disabled || !block) return;
    changeRows(rows.map((item) => ({ ...item, columns: item.columns.map((column) => column.filter((value) => value.id !== id)) })), block.type === 'body');
    setSelectedBlock(null);
  };
  const deleteRow = (id: string): void => {
    const target = rows.find((item) => item.id === id);
    if (disabled || !target) return;
    const next = rows.filter((item) => item.id !== id);
    changeRows(next.length ? next : [{ id: crypto.randomUUID(), background: '#ffffff', columns: [[]] }],
      target.columns.flat().some((item) => item.type === 'body'));
    setSelectedBlock(null); setSelectedRow(null); setTargetColumn(0);
  };
  const sizeStyle = (block: EmailBlock): React.CSSProperties => {
    const live = liveSize?.id === block.id ? liveSize : null;
    const width = live?.width ?? block.width ?? 100;
    const height = live?.height ?? block.height;
    const space = live?.space ?? block.space;
    return {
      ...(width < 100 ? { width: `${width}%`, ...(block.align === 'center' ? { marginInline: 'auto' } : block.align === 'right' ? { marginLeft: 'auto' } : {}) } : {}),
      ...(height ? { minHeight: height } : {}),
      ...(space ? { marginTop: space } : {}),
    };
  };
  const startDrag = (event: React.PointerEvent<HTMLElement>, block: EmailBlock, mode: string): void => {
    if (disabled) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const element = handle.closest<HTMLElement>('[data-email-block-position]');
    if (!element) return;
    const box = element.getBoundingClientRect();
    const columnWidth = element.parentElement?.getBoundingClientRect().width || box.width;
    const start = { x: event.clientX, y: event.clientY, width: box.width, height: box.height, space: block.space ?? 0 };
    const measure = (move: PointerEvent): LiveSize => ({
      id: block.id,
      ...(mode.includes('e') || mode.includes('w') ? { width: snap((start.width + (mode.includes('w') ? -1 : 1) * (move.clientX - start.x) * (block.align === 'center' ? 2 : 1)) / columnWidth * 100, 5, 10, 100) } : {}),
      ...(mode.includes('s') && block.type !== 'image' ? { height: snap(start.height + move.clientY - start.y, 5, 0, 600) } : {}),
      ...(mode.includes('n') ? (() => {
        // Dragging up uses the gap above first, then the item's own top padding, then pulls it over its neighbour.
        const top = emailBlockPadding(block)[0];
        const total = start.space + move.clientY - start.y;
        if (total >= 0) return { space: snap(total, 2, 0, 200), padTop: top };
        if (-total <= top) return { space: 0, padTop: Math.max(0, Math.round(top + total)) };
        return { space: Math.max(-40, Math.round(total + top)), padTop: 0 };
      })() : {}),
    });
    const stop = (): void => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', stop);
    };
    const move = (value: PointerEvent): void => setLiveSize(measure(value));
    const finish = (value: PointerEvent): void => {
      stop(); setLiveSize(null);
      const { id: _id, ...patch } = measure(value);
      changeBlock(patch);
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', () => { stop(); setLiveSize(null); });
  };
  const startColumnDrag = (event: React.PointerEvent<HTMLElement>, target: EmailRow, boundary: number): void => {
    if (disabled) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const rowBox = handle.parentElement!.getBoundingClientRect();
    const base = target.widths ?? (target.columns.length === 2 ? [50, 50] : [34, 33, 33]);
    const before = base.slice(0, boundary - 1).reduce((sum, value) => sum + value, 0);
    const pair = base[boundary - 1]! + base[boundary]!;
    const measure = (move: PointerEvent): number[] => {
      const left = snap((move.clientX - rowBox.left) / rowBox.width * 100 - before, 5, 10, pair - 10);
      return base.map((value, index) => index === boundary - 1 ? left : index === boundary ? pair - left : value);
    };
    const stop = (): void => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', cancel);
    };
    const move = (value: PointerEvent): void => setLiveWidths({ id: target.id, widths: measure(value) });
    const cancel = (): void => { stop(); setLiveWidths(null); };
    const finish = (value: PointerEvent): void => {
      stop(); setLiveWidths(null);
      const widths = measure(value);
      changeRows(rows.map((item) => item.id === target.id ? { ...item, widths } : item));
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', cancel);
  };
  const addBlock = (type: BlockType, rowId = row.id, column = columnIndex, position?: number): void => {
    if (disabled) return;
    const target = rows.find((item) => item.id === rowId);
    if (!target || !target.columns[column] || target.columns[column].length >= 15) {
      setError('Choose a column with fewer than 15 items.'); return;
    }
    const needsBody = type === 'text' && !rows.some((item) => item.columns.some((values) => values.some((value) => value.type === 'body')));
    if (needsBody && target.signature) { setError('Add message text outside the signature.'); return; }
    const created = newEmailBlock(needsBody ? 'body' : type);
    changeRows(rows.map((item) => item.id === rowId ? { ...item, columns: item.columns.map((value, index) => {
      if (index !== column) return value;
      const next = [...value]; next.splice(position ?? next.length, 0, created); return next;
    }) } : item));
    setSelectedRow(rowId); setTargetColumn(column); setSelectedBlock(created.id); setPanel('content'); setError('');
    if (needsBody) requestAnimationFrame(() => bodyElement.current?.focus());
  };
  const moveBlock = (id: string, rowId: string, column: number, position?: number): void => {
    if (disabled) return;
    const source = rows.flatMap((item) => item.columns.flat()).find((item) => item.id === id);
    const target = rows.find((item) => item.id === rowId)?.columns[column];
    const sourceRow = rows.find((item) => item.columns.some((values) => values.some((value) => value.id === id)));
    const targetRow = rows.find((item) => item.id === rowId);
    if (!source || !target || (target.length >= 15 && !target.some((item) => item.id === id))) {
      setError('Choose a column with fewer than 15 items.'); return;
    }
    if (Boolean(sourceRow?.signature) !== Boolean(targetRow?.signature)) {
      setError('Move signature content within its signature rows.'); return;
    }
    changeRows(rows.map((item) => ({ ...item, columns: item.columns.map((values, index) => {
      const next = values.filter((value) => value.id !== id);
      if (item.id === rowId && index === column) {
        const oldPosition = values.findIndex((value) => value.id === id);
        const insertion = position === undefined ? next.length : position - (oldPosition >= 0 && oldPosition < position ? 1 : 0);
        next.splice(insertion, 0, source);
      }
      return next;
    }) })));
    setSelectedRow(rowId); setTargetColumn(column); setSelectedBlock(id); setError('');
  };
  const insertSignature = (): void => {
    if (disabled || signatureBusy) return;
    setSignatureBusy(true); setError('');
    void workspaceFetch<{ signature: string; signatureDocument?: EmailDocument; signatureRows?: EmailRow[] }>('/api/account/signature-settings').then((account) => {
      if (!account.signature.trim()) { setError('Create your signature first, then insert it.'); return; }
      const text = account.signatureDocument ?? documentFromText(account.signature);
      const source = account.signatureRows ?? [{ id: 'signature', background: '#ffffff', columns: [[newEmailBlock('body')]] }];
      const created: EmailRow[] = source.map((item) => ({
        id: crypto.randomUUID(), background: item.background, signature: true,
        columns: item.columns.map((column) => column.map((block) => block.type === 'body'
          ? { ...block, id: crypto.randomUUID(), type: 'text' as const, document: text } : { ...block, id: crypto.randomUUID() })),
      }));
      const existing = current.current.email_design?.rows ?? seedRows;
      if (existing.length + created.length > 30) { setError('A template can contain up to 30 rows.'); return; }
      changeRows([...existing, ...created]);
      setSelectedBlock(null);
    }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Your signature could not load.'))
      .finally(() => setSignatureBusy(false));
  };
  const addRow = (count: number): void => {
    if (disabled) return;
    if (rows.length >= 30) { setError('A template can contain up to 30 rows.'); return; }
    const created: EmailRow = { id: crypto.randomUUID(), background: '#ffffff', columns: Array.from({ length: count }, () => []) };
    changeRows([...rows, created]); setSelectedRow(created.id); setTargetColumn(0); setSelectedBlock(null); setError('');
  };
  const selectBlock = (id: string, rowId: string, column: number): void => {
    setSelectedBlock(id); setSelectedRow(rowId); setTargetColumn(column); setPanel('content');
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches
      && rows.flatMap((item) => item.columns.flat()).find((item) => item.id === id)?.type !== 'body') setSmallView('tools');
  };
  const selectFixed = (block: FixedBlock): void => {
    setFixedBlock(block); setPanel('content');
    if (block !== 'body' && window.matchMedia('(max-width: 1023px)').matches) setSmallView('tools');
  };
  const changeFixed = (patch: Partial<EmailDesign>): void => {
    const value = current.current;
    if (value.email_design) onChange({ ...value, email_design: { ...value.email_design, ...patch } });
  };
  const bodyInput = <textarea aria-label={signatureWorkspace ? 'Signature text' : 'Email body'} ref={(element) => { bodyElement.current = element; bodyRef(element); }} disabled={disabled} maxLength={signatureWorkspace ? 2000 : 10000}
    value={template.email_body} rows={1}
    onFocus={(event) => {
      const location = rows.flatMap((item) => item.columns.flatMap((column, index) => column.map((block) => ({ item, index, block }))))
        .find((value) => value.block.type === 'body');
      if (fixed) selectFixed('body');
      else if (location) selectBlock(location.block.id, location.item.id, location.index);
      onBodySelection(event.currentTarget);
    }} onSelect={(event) => onBodySelection(event.currentTarget)}
    onBlur={(event) => onBodySelection(event.currentTarget)}
    onChange={(event) => onChange({ ...template, email_body: event.target.value })}
    placeholder={signatureWorkspace ? 'Write your signature...' : 'Write your email here...'} className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
    style={{ font: `${design ? 16 : 15}px/1.65 Arial, Helvetica, sans-serif`, color: 'inherit' }} />;

  const itemExtras = (block: EmailBlock): ReactNode => {
    const links = block.links ?? [];
    const updateLink = (index: number, patch: Partial<SocialLink>): void => changeBlock({ links: links.map((value, i) => i === index ? { ...value, ...patch } : value) });
    return <>
      {block.type === 'image' ? <div className="w-full space-y-1 p-1">
        <EmailImageUpload key={block.id} endpoint={signatureWorkspace ? '/api/account/signature-image' : undefined} onBusy={onUpload} onUploaded={(url) => changeBlock({ url })} />
        <input aria-label="Image link" className="crm-input" maxLength={2000} placeholder="Link (https://, mailto:, tel:)" value={block.href ?? ''} onChange={(event) => changeBlock({ href: event.target.value })} />
      </div> : null}
      {block.type === 'button' ? <div className="w-full space-y-1 p-1">
        <input aria-label="Button text" className="crm-input" maxLength={100} placeholder="Button text" value={block.text ?? ''} onChange={(event) => changeBlock({ text: event.target.value })} />
        <input aria-label="Button link" className="crm-input" maxLength={2000} placeholder="Link (https://, mailto:, tel:)" value={block.href ?? ''} onChange={(event) => changeBlock({ href: event.target.value })} />
      </div> : null}
      {block.type === 'divider' ? <label className="flex items-center gap-1 p-1 text-xs">Line color
        <input type="color" aria-label="Line color" value={block.color} onChange={(event) => changeBlock({ color: event.target.value })} /></label> : null}
      {block.type === 'social' ? <div className="w-full space-y-1 p-1">
        {links.map((link, index) => <div key={index} className="flex gap-1">
          <select aria-label={`Icon ${index + 1}`} className="crm-input w-28 shrink-0" value={link.network} onChange={(event) => updateLink(index, { network: event.target.value as SocialNetwork })}>
            {Object.entries(SOCIAL_NETWORKS).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select>
          <input aria-label={`Icon ${index + 1} link`} className="crm-input min-w-0 flex-1" maxLength={2000} placeholder="Link (optional)" value={link.href} onChange={(event) => updateLink(index, { href: event.target.value })} />
          <button type="button" className="rounded p-1 hover:bg-cui-light" aria-label={`Remove icon ${index + 1}`} onClick={() => changeBlock({ links: links.filter((_, i) => i !== index) })}><Trash2 size={14} /></button>
        </div>)}
        <button type="button" className="crm-button" disabled={links.length >= 8} onClick={() => changeBlock({ links: [...links, { network: 'facebook', href: '' }] })}>Add icon</button>
      </div> : null}
    </>;
  };

  return <div className="flex min-h-0 flex-1 flex-col" onKeyDown={historyKey}>
    <div className="flex flex-wrap items-center gap-2 border-b border-cui-border px-3 py-1">
      {channelControl}
      <div role="group" aria-label="Canvas mode" className="crm-tabs">
        <button type="button" className="crm-tab px-2" aria-label="Edit email" aria-pressed={!preview} onClick={() => setPreview(false)}>Edit</button>
        <button type="button" className="crm-tab px-2" aria-pressed={preview} onClick={() => { setPreview(true); setSmallView('canvas'); }}>Preview</button>
      </div>
      <div role="group" aria-label="Canvas width" className="crm-tabs hidden lg:flex">
        <button type="button" className="crm-tab" aria-label="Desktop" title="Desktop" aria-pressed={!mobile} onClick={() => setMobile(false)}><Monitor size={16} /></button>
        <button type="button" className="crm-tab" aria-label="Mobile" title="Mobile" aria-pressed={mobile} onClick={() => setMobile(true)}><Smartphone size={16} /></button>
      </div>
      {!fixed ? <div role="group" aria-label="Layout history" className="ml-auto hidden gap-1 lg:flex">
        <button type="button" className="crm-button" aria-label="Undo layout" title="Undo layout"         disabled={disabled || !history.length} onClick={undo}><Undo2 size={16} /></button>
                <button type="button" className="crm-button" aria-label="Redo layout" title="Redo layout" disabled={disabled || !future.length} onClick={redo}><Redo2 size={16} /></button>
      </div> : null}
      <div role="group" aria-label="Builder panel" className="lg:hidden">
        <button type="button" className="crm-button px-2" aria-label={smallView === 'tools' ? 'Show canvas' : 'Show tools'}
          onClick={() => setSmallView(smallView === 'tools' ? 'canvas' : 'tools')}>
          {smallView === 'tools' ? 'Canvas' : 'Tools'}
        </button>
      </div>
      <details className="relative ml-auto lg:hidden">
        <summary className="crm-button cursor-pointer list-none px-2" aria-label="Canvas options" title="Canvas options"><MoreHorizontal size={16} /></summary>
        <div className="absolute right-0 top-full z-20 mt-1 flex min-w-40 flex-col gap-1 rounded border border-cui-border bg-cui-panel p-2 shadow-panel">
          <button type="button" className="crm-button" aria-pressed={!mobile} onClick={() => setMobile(false)}>Desktop width</button>
          <button type="button" className="crm-button" aria-pressed={mobile} onClick={() => setMobile(true)}>Mobile width</button>
          {!fixed ? <>
            <button type="button" className="crm-button" disabled={disabled || !history.length} onClick={undo}>Undo layout</button>
            <button type="button" className="crm-button" disabled={disabled || !future.length} onClick={redo}>Redo layout</button>
          </> : null}
        </div>
      </details>
    </div>
    {error ? <p role="alert" className="px-3 py-2 text-sm text-cui-danger">{error}</p> : null}
    <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(22rem,1fr)_minmax(0,40rem)]">
      <aside aria-label="Email builder tools" className={`${smallView === 'tools' ? 'block' : 'hidden'} min-h-0 overflow-y-auto border-r border-cui-border bg-cui-panel p-4 lg:block`}>
        <div role="group" aria-label="Builder tools" className="crm-tabs mb-4">
          <button type="button" className="crm-tab" aria-pressed={panel === 'content'} onClick={() => setPanel('content')}>Content</button>
          {!signatureWorkspace ? <button type="button" className="crm-tab" aria-pressed={panel === 'settings'} onClick={() => setPanel('settings')}>Settings</button> : null}
        </div>
        <fieldset disabled={disabled} className="space-y-4">
          {panel === 'settings' ? <>{settings}{!design ? <label className="block text-xs font-semibold">Email layout
            <select className="crm-input mt-1" value="plain" onChange={(event) => {
              const layout = event.target.value;
              if (layout === 'letter' || layout === 'welcome' || layout === 'announcement') {
                onChange({ ...template, email_design: { ...DEFAULT_EMAIL_DESIGN, layout } });
              }
            }}><option value="plain">Simple email</option><option value="letter">Branded letter</option><option value="welcome">Welcome</option><option value="announcement">Announcement / invitation</option></select>
          </label> : null}{fixed && design ? <>
            <label className="block text-xs font-semibold">Email layout<select className="crm-input mt-1" value={design.layout} onChange={(event) => {
              const layout = event.target.value;
              if (layout === 'plain') {
                if (window.confirm('Switch to a simple email and remove this design? Save to keep the change.')) onChange({ ...template, email_design: undefined });
              } else if (layout === 'letter' || layout === 'welcome' || layout === 'announcement') changeFixed({ layout });
            }}><option value="plain">Simple email</option><option value="letter">Branded letter</option><option value="welcome">Welcome</option><option value="announcement">Announcement / invitation</option></select></label>
            <label className="block text-xs font-semibold">Brand color<input type="color" className="mt-1 block" value={design.accent_color} onChange={(event) => changeFixed({ accent_color: event.target.value })} /></label>
            <label className="block text-xs font-semibold">Email background<input type="color" className="mt-1 block" value={design.background_color} onChange={(event) => changeFixed({ background_color: event.target.value })} /></label>
          </> : <label className="block text-xs font-semibold">Email background
            <input type="color" className="mt-1 block" value={design?.background_color ?? DEFAULT_EMAIL_DESIGN.background_color}
              onChange={(event) => {
                const value = current.current; setHistory((values) => [...values.slice(-29), { design: value.email_design }]); setFuture([]);
                onChange({ ...value, email_design: { ...(value.email_design ?? DEFAULT_EMAIL_DESIGN), rows, background_color: event.target.value } });
              }} /></label>}</> : fixed && design ? fixedBlock ? <>
            <button type="button" className="text-sm font-semibold text-cui-primary" onClick={() => setFixedBlock(null)}>← All content</button>
            <h3 className="font-semibold capitalize">{fixedBlock === 'image' ? 'Banner' : fixedBlock === 'body' ? 'Message' : fixedBlock}</h3>
            {fixedBlock === 'body' ? <><p className="text-xs text-cui-muted">Write directly in the email canvas.</p>{tags}</> : null}
            {fixedBlock === 'brand' ? <>
              <label className="block text-xs font-semibold">Brand name<input className="crm-input mt-1" maxLength={100} value={design.brand_name} onChange={(event) => changeFixed({ brand_name: event.target.value })} /></label>
              <EmailImageUpload label="Upload logo image" onBusy={onUpload} onUploaded={(logo_url) => changeFixed({ logo_url })} />
              {design.logo_url ? <button type="button" className="crm-button" onClick={() => changeFixed({ logo_url: '' })}>Remove logo</button> : null}
            </> : null}
            {fixedBlock === 'heading' ? <>
              <label className="block text-xs font-semibold">Heading<input className="crm-input mt-1" maxLength={200} value={design.heading} onChange={(event) => changeFixed({ heading: event.target.value })} /></label>
              {design.heading ? <button type="button" className="crm-button-danger" onClick={() => changeFixed({ heading: '' })}>Remove heading</button> : null}
            </> : null}
            {fixedBlock === 'image' ? <>
              <EmailImageUpload label="Upload banner image" onBusy={onUpload} onUploaded={(image_url) => changeFixed({ image_url })} />
              {design.image_url ? <>
                <label className="block text-xs font-semibold">Banner description<input className="crm-input mt-1" maxLength={200} value={design.image_alt} onChange={(event) => changeFixed({ image_alt: event.target.value })} /></label>
                <label className="block text-xs font-semibold">Banner link<input className="crm-input mt-1" maxLength={2000} value={design.image_link_url ?? ''} onChange={(event) => changeFixed({ image_link_url: event.target.value })} /></label>
                <button type="button" className="crm-button" onClick={() => changeFixed({ image_url: '', image_alt: '', image_link_url: '' })}>Remove banner</button>
              </> : null}
            </> : null}
            {fixedBlock === 'button' ? <>
              <label className="block text-xs font-semibold">Button label<input className="crm-input mt-1" maxLength={80} value={design.button_label} onChange={(event) => changeFixed({ button_label: event.target.value })} /></label>
              <label className="block text-xs font-semibold">Button link<input className="crm-input mt-1" maxLength={2000} value={design.button_url} onChange={(event) => changeFixed({ button_url: event.target.value })} /></label>
              {design.button_url ? <button type="button" className="crm-button-danger" onClick={() => changeFixed({ button_url: '' })}>Remove button</button> : null}
            </> : null}
          </> : <>
            <h3 className="text-sm font-semibold">Edit content</h3>
            <p className="text-xs text-cui-muted">Select an item on the email or choose one below.</p>
            <div className="grid grid-cols-2 gap-2">{([['brand', 'Brand'], ['heading', 'Heading'], ['image', 'Banner'], ['button', 'Button']] as const).map(([id, label]) =>
              <button key={id} type="button" className="crm-button min-h-16" onClick={() => selectFixed(id)}>{label}</button>)}</div>
            {tags}
            <button type="button" className="crm-button" onClick={() => {
              if (!window.confirm('Convert this fixed design to an editable layout? The layout may look different. Review it before saving.')) return;
              changeFixed({ rows: emailDesignRows(design) }); setFixedBlock(null);
            }}>Convert to editable layout</button>
          </> : blockLocation ? <>
            <button type="button" className="text-sm font-semibold text-cui-primary" onClick={() => setSelectedBlock(null)}>← All content</button>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold capitalize">{blockLocation.block.type === 'body' ? 'Message' : blockLocation.block.type}</h3>
            </div>
            {blockLocation.block.type === 'body' ? <>{tags}</> : null}
            {blockLocation.block.type === 'text' ? <>
              <p className="text-xs text-cui-muted">{signatureWorkspace ? 'Insert agent details in the signature text.' : 'This is reusable fixed text. Insert personalization tags in the message or subject.'}</p>
              <EmailTextEditor label="Text" value={blockLocation.block.document}
                onChange={(document) => changeBlock({ document })} />
            </> : null}
            {blockLocation.block.type === 'image' ? <label className="block text-xs font-semibold">Image description (optional)<input className="crm-input mt-1" maxLength={200} value={blockLocation.block.alt ?? ''} onChange={(event) => changeBlock({ alt: event.target.value })} /></label> : null}
            <div>
              <h4 className="text-sm font-semibold">Size</h4>
              <div className="mt-2 space-y-2">
                <label className="block text-xs">Width ({blockLocation.block.width ?? 100}%)<input type="range" className="block w-full" min={10} max={100} step={5}
                  value={blockLocation.block.width ?? 100} onChange={(event) => changeBlock({ width: Number(event.target.value) })} /></label>
                <label className="block text-xs">Minimum height ({blockLocation.block.height ?? 0}px)<input type="range" className="block w-full" min={0} max={600} step={10}
                  value={blockLocation.block.height ?? 0} onChange={(event) => changeBlock({ height: Number(event.target.value) })} /></label>
              </div>
            </div>
            <div>
              <h4 className="text-sm font-semibold">Style</h4>
              <div className="mt-2 grid grid-cols-2 gap-3">
                {(['color', 'background'] as const).map((field) => <label key={field} className="text-xs capitalize">{field}<input type="color" className="block" value={blockLocation.block[field]} onChange={(event) => changeBlock({ [field]: event.target.value })} /></label>)}
                {([['border', 8], ['radius', 40]] as const).map(([field, max]) => <label key={field} className="text-xs capitalize">{field} (px)<input type="number" className="crm-input" min={0} max={max} value={blockLocation.block[field]} onChange={(event) => changeBlock({ [field]: Number(event.target.value) })} /></label>)}
                <label className="text-xs">Space above (px)<input type="number" className="crm-input" min={-40} max={200} value={blockLocation.block.space ?? 0}
                  onChange={(event) => changeBlock({ space: Math.min(200, Math.max(-40, Math.round(Number(event.target.value) || 0))) })} /></label>
                <fieldset className="col-span-2">
                  <legend className="text-xs">Padding (px)</legend>
                  <div className="mt-1 grid grid-cols-5 gap-2">
                    <label className="text-xs">All<input type="number" className="crm-input" min={0} max={60} value={blockLocation.block.padding}
                      onChange={(event) => changeBlock({ padding: Math.min(60, Math.max(0, Math.round(Number(event.target.value) || 0))), padTop: undefined, padRight: undefined, padBottom: undefined, padLeft: undefined })} /></label>
                    {([['Top', 'padTop'], ['Right', 'padRight'], ['Bottom', 'padBottom'], ['Left', 'padLeft']] as const).map(([label, field]) => <label key={field} className="text-xs">{label}
                      <input type="number" className="crm-input" min={0} max={60} value={emailBlockPadding(blockLocation.block)[['padTop', 'padRight', 'padBottom', 'padLeft'].indexOf(field)]}
                        onChange={(event) => changeBlock({ [field]: Math.min(60, Math.max(0, Math.round(Number(event.target.value) || 0))) })} /></label>)}
                  </div>
                </fieldset>
                <label className="text-xs">Align<select className="crm-input" value={blockLocation.block.align} onChange={(event) => {
                  const align = event.target.value; if (align === 'left' || align === 'center' || align === 'right') changeBlock({ align });
                }}><option>left</option><option>center</option><option>right</option></select></label>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="crm-button" disabled={blockLocation.position === 0} onClick={() => moveBlock(blockLocation.block.id, blockLocation.row.id, blockLocation.column, blockLocation.position - 1)}>Move up</button>
              <button type="button" className="crm-button" disabled={blockLocation.position === blockLocation.row.columns[blockLocation.column].length - 1} onClick={() => moveBlock(blockLocation.block.id, blockLocation.row.id, blockLocation.column, blockLocation.position + 2)}>Move down</button>
              {blockLocation.block.type !== 'body' ? <button type="button" className="crm-button" disabled={blockLocation.row.columns[blockLocation.column].length >= 15} onClick={() => {
                const copy = { ...blockLocation.block, id: crypto.randomUUID() };
                changeRows(rows.map((item) => item.id === blockLocation.row.id ? { ...item, columns: item.columns.map((column, index) => {
                  if (index !== blockLocation.column) return column;
                  const next = [...column]; next.splice(blockLocation.position + 1, 0, copy); return next;
                }) } : item)); setSelectedBlock(copy.id);
              }}>Duplicate</button> : null}
            </div>
            <label className="block text-xs font-semibold">Move to column<select className="crm-input mt-1" value=""
              onChange={(event) => { const [rowId, column] = event.target.value.split(':'); if (rowId) moveBlock(blockLocation.block.id, rowId, Number(column)); }}>
              <option value="">Choose destination</option>{rows.flatMap((item, index) => item.columns.map((_, column) =>
                <option key={`${item.id}:${column}`} value={`${item.id}:${column}`}>Row {index + 1}, column {column + 1}</option>))}
            </select></label>
          </> : <>
            <h3 className="text-sm font-semibold">Add content</h3>
            {!rows.some((item) => item.columns.some((column) => column.some((value) => value.type === 'body'))) ?
              <p className="text-xs text-cui-danger">Add Text to write {signatureWorkspace ? 'the signature' : 'the message'} before saving.</p> : null}
            {!signatureWorkspace ? <p className="text-xs text-cui-muted">Drag content onto the email, or click to add it to the selected column. Drag an item’s handle to reorder it.</p> : null}
            {tags}
            <div className="grid grid-cols-2 gap-2">{blocks.map(({ type, label, icon: Icon }) =>
              <button key={type} type="button" draggable={!disabled} onDragStart={(event) => { event.dataTransfer.setData('text/plain', `new:${type}`); setDragging(true); }}
                onDragEnd={() => { setDragging(false); setDropTarget(null); }}
                onClick={() => addBlock(type)} className="relative flex min-h-20 cursor-grab flex-col items-center justify-center gap-2 rounded border border-cui-border text-sm hover:bg-cui-light">
                <GripVertical size={14} className="absolute left-1 top-1 text-cui-muted" aria-hidden="true" />
                <Icon size={20} aria-hidden="true" />{label}</button>)}</div>
            <h3 className="text-sm font-semibold">Add layout</h3>
            <div className="grid grid-cols-3 gap-2">{[1, 2, 3].map((count) =>
              <button key={count} type="button" draggable={!disabled} onDragStart={(event) => { event.dataTransfer.setData('text/plain', `row:${count}`); setDragging(true); }}
                onDragEnd={() => { setDragging(false); setDropTarget(null); }}
                className="crm-button flex cursor-grab flex-col items-center gap-1" onClick={() => addRow(count)}>
                <LayoutGrid size={18} aria-hidden="true" />{count} {count === 1 ? 'column' : 'columns'}</button>)}</div>
            {!signatureWorkspace ? <><h3 className="text-sm font-semibold">Signature</h3>
            <button type="button" className="crm-button flex w-full items-center justify-center gap-2" disabled={disabled || fixed || signatureBusy || hasSignatureRow(rows)}
              onClick={insertSignature}><PenLine size={16} aria-hidden="true" />{hasSignatureRow(rows) ? 'Signature added' : signatureBusy ? 'Inserting...' : 'Insert signature'}</button>
            <p className="text-xs text-cui-muted">Inserts an editable copy of your signature.</p></> : null}
            <label className="block text-xs font-semibold">Selected column<select className="crm-input mt-1" value={`${row.id}:${columnIndex}`} onChange={(event) => {
              const [rowId, column] = event.target.value.split(':'); setSelectedRow(rowId); setTargetColumn(Number(column));
            }}>{rows.flatMap((item, index) => item.columns.map((_, column) =>
              <option key={`${item.id}:${column}`} value={`${item.id}:${column}`}>Row {index + 1}, column {column + 1}</option>))}</select></label>
            {row.columns.length > 1 ? <label className="block text-xs font-semibold">Column widths<select className="crm-input mt-1"
              value={(row.widths ?? []).join('/')} onChange={(event) => changeRows(rows.map((item) => item.id === row.id
                ? { ...item, widths: event.target.value ? event.target.value.split('/').map(Number) : undefined } : item))}>
              <option value="">Equal</option>
              {(row.columns.length === 2 ? ['25/75', '30/70', '70/30', '75/25'] : ['50/25/25', '25/50/25', '25/25/50']).map((value) =>
                <option key={value} value={value}>{value.replace(/\//g, ' / ')}</option>)}
            </select></label> : null}
            {row.columns.length > 1 ? <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold">Column gap (px)<input type="number" className="crm-input mt-1" min={0} max={40} value={row.gap ?? 0}
                onChange={(event) => changeRows(rows.map((item) => item.id === row.id ? { ...item, gap: Math.min(40, Math.max(0, Math.round(Number(event.target.value) || 0))) } : item))} /></label>
              <label className="text-xs font-semibold">Vertical align<select className="crm-input mt-1" value={row.valign ?? 'top'} onChange={(event) => {
                const valign = event.target.value;
                if (valign === 'top' || valign === 'middle' || valign === 'bottom') changeRows(rows.map((item) => item.id === row.id ? { ...item, valign } : item));
              }}><option value="top">Top</option><option value="middle">Middle</option><option value="bottom">Bottom</option></select></label>
            </div> : null}
            <div className="flex flex-wrap gap-2">
                <label className="text-xs">Background <input type="color" value={row.background} onChange={(event) =>
                  changeRows(rows.map((item) => item.id === row.id ? { ...item, background: event.target.value } : item))} /></label>
                <button type="button" className="crm-button" disabled={rows.indexOf(row) === 0} onClick={() => {
                  const next = [...rows], index = next.indexOf(row); next.splice(index, 1); next.splice(index - 1, 0, row); changeRows(next);
                }}>Move row up</button>
                <button type="button" className="crm-button" disabled={rows.indexOf(row) === rows.length - 1} onClick={() => {
                  const next = [...rows], index = next.indexOf(row); next.splice(index, 1); next.splice(index + 1, 0, row); changeRows(next);
                }}>Move row down</button>
            </div>
          </>}
        </fieldset>
      </aside>
      <div className={`${smallView === 'canvas' ? 'block' : 'hidden'} min-h-0 overflow-y-auto bg-cui-body p-3 lg:block lg:p-4`}>
        {preview ? <div className="mx-auto max-w-[640px] lg:mr-0">
          <EmailDesignPreview width={mobile ? 'mobile' : 'desktop'} hideWidthControls includeSignature={!signatureWorkspace} body={signatureWorkspace ? template.email_body.replace(/\{\{\s*agent_name\s*\}\}/g, 'Agent name').replace(/\{\{\s*agent_role\s*\}\}/g, 'Agent role').replace(/\{\{\s*agency_name\s*\}\}/g, 'Agency').replace(/\{\{\s*agent_email\s*\}\}/g, 'agent@example.com').replace(/\{\{\s*agent_phone\s*\}\}/g, 'Agent phone') : renderSalesTemplate(template, 'email', {
            contact_name: 'Contact name', agent_name: 'Agent name', agency_name: 'Your agency',
          }).body} design={design} />
        </div> : fixed && design ? <div aria-label="Editable email canvas" className="mx-auto min-h-96 max-w-[640px] p-3 sm:p-6 lg:mr-0"
          style={{ background: design.background_color }}>
          <div className="mx-auto bg-white shadow-card" style={{ width: mobile ? 360 : 600, maxWidth: '100%', borderTop: `6px solid ${design.accent_color}`, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 15 }}>
            <button type="button" aria-label="Edit brand" className={`block w-full px-7 py-6 font-bold ${fixedBlock === 'brand' ? 'outline outline-2 outline-cui-primary' : 'hover:outline hover:outline-1 hover:outline-cui-primary'}`}
              style={{ color: design.accent_color, fontSize: 20, textAlign: design.layout === 'welcome' ? 'center' : 'left' }}
              onClick={() => selectFixed('brand')}>
              {design.logo_url ? <img src={design.logo_url} alt={design.brand_name} width={160} className="block h-auto max-w-full" /> : design.brand_name || <span className="text-sm font-normal text-cui-muted">Add brand</span>}
            </button>
            {design.layout === 'announcement' && design.image_url ? <button type="button" aria-label="Edit banner" className="block w-full hover:outline hover:outline-1 hover:outline-cui-primary" onClick={() => selectFixed('image')}>
              <img src={design.image_url} alt={design.image_alt} className="block h-auto w-full" /></button> : null}
            <div className="px-7 py-6">
              {design.heading ? <button type="button" aria-label="Edit heading" className="mb-6 block w-full text-left text-[28px] font-bold leading-tight text-[#263238] hover:outline hover:outline-1 hover:outline-cui-primary" onClick={() => selectFixed('heading')}>{design.heading}</button> : null}
              <div className={fixedBlock === 'body' ? 'outline outline-2 outline-cui-primary' : 'hover:outline hover:outline-1 hover:outline-cui-primary'}>{bodyInput}</div>
              {design.button_url ? <button type="button" aria-label="Edit button" className="my-6 rounded px-6 py-3 font-bold hover:outline hover:outline-1 hover:outline-cui-primary"
                style={{ background: design.accent_color, color: (() => {
                  const rgb = [1, 3, 5].map((offset) => parseInt(design.accent_color.slice(offset, offset + 2), 16) / 255)
                    .map((color) => color <= 0.04045 ? color / 12.92 : ((color + 0.055) / 1.055) ** 2.4);
                  return rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722 > 0.179 ? '#000000' : '#ffffff';
                })() }} onClick={() => selectFixed('button')}>{design.button_label}</button> : null}
            </div>
            {design.layout !== 'announcement' && design.image_url ? <button type="button" aria-label="Edit banner" className="block w-full hover:outline hover:outline-1 hover:outline-cui-primary" onClick={() => selectFixed('image')}>
              <img src={design.image_url} alt={design.image_alt} className="block h-auto w-full" /></button> : null}
          </div>
        </div> : <div aria-label="Editable email canvas" className="mx-auto min-h-96 shadow-card lg:mr-0"
          onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
            const value = event.dataTransfer.getData('text/plain');
            if (value === 'row:1' || value === 'row:2' || value === 'row:3') { event.preventDefault(); addRow(Number(value.slice(4))); }
            setDragging(false); setDropTarget(null);
          }}
          style={{ width: mobile ? 360 : 600, maxWidth: '100%', background: design?.background_color ?? '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif' }}>
          {rows.map((item, rowIndex) => <div key={item.id} role="group" aria-label={`Row ${rowIndex + 1}`} tabIndex={0}
            className={`relative flex ${selectedRow === item.id && !selectedBlock ? 'outline outline-2 outline-cui-primary' : ''}`}
            onFocus={(event) => { if (event.target === event.currentTarget) { setSelectedRow(item.id); setSelectedBlock(null); } }}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === 'Delete' || event.key === 'Backspace')) {
                event.preventDefault(); event.stopPropagation(); deleteRow(item.id);
              }
            }} style={{ background: item.background }}>
            {selectedRow === item.id && !selectedBlock ? <button type="button" aria-label={`Delete row ${rowIndex + 1}`}
              title="Delete row" disabled={disabled} className="absolute right-1 top-1 z-20 rounded border border-cui-border bg-cui-panel p-1 text-cui-danger"
              onClick={(event) => { event.stopPropagation(); deleteRow(item.id); }}><Trash2 size={16} /></button> : null}
            {item.columns.map((column, index) => <div key={index} aria-label={`Row ${rowIndex + 1} column ${index + 1}`}
              className={`min-w-0 ${dragging ? 'outline outline-1 outline-dashed outline-cui-primary' : ''}`}
              style={{ flex: `${(liveWidths?.id === item.id ? liveWidths.widths : item.widths)?.[index] ?? 1} 1 0%`,
                alignSelf: item.valign === 'middle' ? 'center' : item.valign === 'bottom' ? 'flex-end' : 'stretch',
                ...(item.gap && index < item.columns.length - 1 ? { paddingRight: item.gap } : {}) }}
              onDragOver={(event) => {
                event.preventDefault();
                const element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-email-block-position]') : null;
                const position = element && event.currentTarget.contains(element) ? Number(element.dataset.emailBlockPosition)
                  + (event.clientY >= element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2 ? 1 : 0) : column.length;
                setDropTarget(`${item.id}:${index}:${position}`);
              }} onDrop={(event) => {
                event.preventDefault(); const value = event.dataTransfer.getData('text/plain');
                const position = dropTarget?.startsWith(`${item.id}:${index}:`) ? Number(dropTarget.split(':')[2]) : column.length;
                if (value.startsWith('new:')) {
                  const type = blocks.find((item) => item.type === value.slice(4))?.type;
                  if (type) { event.stopPropagation(); addBlock(type, item.id, index, position); }
                } else if (value.startsWith('block:')) { event.stopPropagation(); moveBlock(value.slice(6), item.id, index, position); }
                setDragging(false); setDropTarget(null);
              }} onClick={() => { setSelectedRow(item.id); setTargetColumn(index); }}>
              {column.length === 0 ? <button type="button" className="min-h-16 w-full border border-dashed border-cui-border text-xs text-cui-muted"
                onKeyDown={(event) => {
                  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); deleteRow(item.id); }
                }}
                onClick={() => { setSelectedBlock(null); setSelectedRow(item.id); setTargetColumn(index); }}>Drop content here</button> : null}
              {column.map((itemBlock, position) => <div key={itemBlock.id} data-email-block-position={position}
                tabIndex={0} role="group" aria-label={itemBlock.type === 'body' ? 'Message' : itemBlock.type}
                onFocus={(event) => { if (event.target === event.currentTarget) selectBlock(itemBlock.id, item.id, index); }}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && itemBlock.type !== 'body') {
                    event.preventDefault();
                    changeBlock({ space: Math.min(200, Math.max(-40, (itemBlock.space ?? 0) + (event.key === 'ArrowDown' ? 1 : -1) * (event.shiftKey ? 10 : 2))) });
                    return;
                  }
                  if (event.target === event.currentTarget && (event.key === 'Delete' || event.key === 'Backspace')) {
                    event.preventDefault(); event.stopPropagation(); deleteBlock(itemBlock.id);
                  }
                }}
                onClick={(event) => { event.stopPropagation(); selectBlock(itemBlock.id, item.id, index); }}
                className={`group relative cursor-pointer ${selectedBlock === itemBlock.id ? 'outline outline-2 outline-cui-primary' : 'hover:outline hover:outline-1 hover:outline-cui-primary'}`}
                style={{ padding: (() => {
                  const [top, right, bottom, left] = emailBlockPadding(itemBlock);
                  return `${liveSize?.id === itemBlock.id && liveSize.padTop !== undefined ? liveSize.padTop : top}px ${right}px ${bottom}px ${left}px`;
                })(), textAlign: itemBlock.align, color: itemBlock.color, background: itemBlock.background,
                  ...sizeStyle(itemBlock),
                  border: `${itemBlock.border}px solid ${itemBlock.color}`, borderRadius: itemBlock.radius,
                  boxShadow: dropTarget === `${item.id}:${index}:${position}` ? 'inset 0 4px #20a8d8'
                    : dropTarget === `${item.id}:${index}:${position + 1}` && position === column.length - 1 ? 'inset 0 -4px #20a8d8' : undefined }}>
                <span draggable={!disabled} role="img" aria-label={`Drag ${itemBlock.type}`} title="Drag to move"
                  className={`absolute -left-3 top-1 z-10 cursor-grab rounded border border-cui-border bg-cui-panel p-1 text-cui-muted group-hover:opacity-100 group-focus-within:opacity-100 ${selectedBlock === itemBlock.id ? 'opacity-100' : 'opacity-0'}`}
                  onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.setData('text/plain', `block:${itemBlock.id}`); setDragging(true); }}
                  onDragEnd={() => { setDragging(false); setDropTarget(null); }}><GripVertical size={14} /></span>
                {itemBlock.type === 'body' ? bodyInput : null}
                {itemBlock.type === 'text' ? <BlockText block={itemBlock} /> : null}
                {itemBlock.type === 'image' ? itemBlock.url ? <img src={itemBlock.url} alt={itemBlock.alt ?? ''} className="block h-auto w-full" style={{ borderRadius: itemBlock.radius }} /> : <p className="py-5 text-center text-sm text-cui-muted">Select to upload an image</p> : null}
                {itemBlock.type === 'button' ? <span className="inline-block px-5 py-3 font-bold" style={{ color: itemBlock.color, background: itemBlock.background, borderRadius: itemBlock.radius }}>{itemBlock.text}</span> : null}
                {itemBlock.type === 'social' ? (itemBlock.links?.length ? itemBlock.links.map((link, linkIndex) => <span key={linkIndex} title={SOCIAL_NETWORKS[link.network].label}
                  className="mb-1 mr-1.5 inline-block h-7 min-w-7 rounded-full px-1 text-center text-xs font-bold leading-7 text-white"
                  style={{ background: SOCIAL_NETWORKS[link.network].color }}>{SOCIAL_NETWORKS[link.network].mark}</span>)
                  : <p className="py-3 text-center text-sm text-cui-muted">Select to add social icons</p>) : null}
                {itemBlock.type === 'divider' ? <hr style={{ border: 0, borderTop: `1px solid ${itemBlock.color}` }} /> : null}
                {itemBlock.type === 'spacer' ? <div style={{ height: 16 }} /> : null}
                {selectedBlock === itemBlock.id ? <div role="toolbar" aria-label="Item tools" onClick={(event) => event.stopPropagation()}
                  style={{ color: '#263238', textAlign: 'left', fontSize: 13, cursor: 'default' }}
                  className="absolute left-0 top-full z-30 mt-1 flex w-max max-w-[340px] flex-wrap gap-0.5 rounded border border-cui-border bg-cui-panel p-0.5 shadow-card">
                  {itemExtras(itemBlock)}
                  {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([align, Icon]) => <button key={align} type="button"
                    aria-label={`Align ${align}`} title={`Align ${align}`} aria-pressed={itemBlock.align === align} disabled={disabled}
                    className="rounded p-1 hover:bg-cui-light aria-pressed:bg-cui-light aria-pressed:text-cui-primary" onClick={() => changeBlock({ align })}><Icon size={16} /></button>)}
                  {itemBlock.type !== 'body' ? <>
                    <button type="button" aria-label="Narrower" title="Narrower" disabled={disabled || (itemBlock.width ?? 100) <= 10} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                      onClick={() => changeBlock({ width: Math.max(10, (itemBlock.width ?? 100) - 10) })}><ChevronsRightLeft size={16} /></button>
                    <button type="button" aria-label="Wider" title="Wider" disabled={disabled || (itemBlock.width ?? 100) >= 100} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                      onClick={() => changeBlock({ width: Math.min(100, (itemBlock.width ?? 100) + 10) })}><ChevronsLeftRight size={16} /></button>
                  </> : null}
                  <button type="button" aria-label="Shorter" title="Shorter" disabled={disabled || !itemBlock.height} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                    onClick={() => changeBlock({ height: Math.max(0, (itemBlock.height ?? 0) - 20) })}><ChevronsDownUp size={16} /></button>
                  <button type="button" aria-label="Taller" title="Taller" disabled={disabled || (itemBlock.height ?? 0) >= 600} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                    onClick={() => changeBlock({ height: Math.min(600, (itemBlock.height ?? 0) + 20) })}><ChevronsUpDown size={16} /></button>
                  <button type="button" aria-label="Move up" title="Move up" disabled={disabled || position === 0} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                    onClick={() => moveBlock(itemBlock.id, item.id, index, position - 1)}><ArrowUp size={16} /></button>
                  <button type="button" aria-label="Move down" title="Move down" disabled={disabled || position === column.length - 1} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                    onClick={() => moveBlock(itemBlock.id, item.id, index, position + 2)}><ArrowDown size={16} /></button>
                  {itemBlock.type !== 'body' ? <button type="button" aria-label="Duplicate" title="Duplicate" disabled={disabled || column.length >= 15} className="rounded p-1 hover:bg-cui-light disabled:opacity-40"
                    onClick={() => {
                      const copy = { ...itemBlock, id: crypto.randomUUID() };
                      changeRows(rows.map((value) => value.id === item.id ? { ...value, columns: value.columns.map((values, columnPosition) => {
                        if (columnPosition !== index) return values;
                        const next = [...values]; next.splice(position + 1, 0, copy); return next;
                      }) } : value)); setSelectedBlock(copy.id);
                    }}><Copy size={16} /></button> : null}
                  <button type="button" aria-label={`Delete ${itemBlock.type === 'body' ? 'message' : itemBlock.type}`}
                    title="Delete" disabled={disabled} className="rounded p-1 text-cui-danger hover:bg-cui-light"
                    onClick={() => deleteBlock(itemBlock.id)}><Trash2 size={16} /></button>
                </div> : null}
                {selectedBlock === itemBlock.id && itemBlock.type !== 'body' ? RESIZE_HANDLES.filter((handle) => !(itemBlock.type === 'image' && handle.mode === 's')).map((handle) => <span key={handle.mode} role="separator"
                  aria-label={handle.label} title={handle.label}
                  className={`absolute z-30 ${handle.className}`}
                  onPointerDown={(event) => startDrag(event, itemBlock, handle.mode)} />) : null}
                {itemBlock.type !== 'body' ? <button type="button" aria-label={`Edit ${itemBlock.type}`}
                  className="absolute inset-0 w-full opacity-0 focus:opacity-100 focus:outline focus:outline-2 focus:outline-cui-primary"
                  onKeyDown={(event) => {
                    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteBlock(itemBlock.id); }
                  }}
                  onClick={() => selectBlock(itemBlock.id, item.id, index)} /> : null}
              </div>)}
            </div>)}
            {selectedRow === item.id && item.columns.length > 1 ? item.columns.slice(1).map((_, offset) => {
              const widths = (liveWidths?.id === item.id ? liveWidths.widths : item.widths) ?? item.columns.map(() => 100 / item.columns.length);
              return <span key={offset} role="separator" aria-orientation="vertical" aria-label={`Drag to resize columns ${offset + 1} and ${offset + 2}`} title="Drag to resize columns"
                className="absolute inset-y-0 z-30 w-2 -translate-x-1/2 cursor-col-resize"
                style={{ left: `${widths.slice(0, offset + 1).reduce((sum, value) => sum + value, 0)}%` }}
                onPointerDown={(event) => startColumnDrag(event, item, offset + 1)} />;
            }) : null}
          </div>)}
        </div>}
      </div>
    </div>
  </div>;
}
