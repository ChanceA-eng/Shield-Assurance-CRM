'use client';

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Copy, FileText, LayoutGrid, SlidersHorizontal, Share2, GripVertical, Image, Plus, Minus, Monitor, MoreHorizontal, MousePointer2, PenLine, Redo2, Smartphone, Space, Trash2, Type, Undo2 } from 'lucide-react';
import { DEFAULT_EMAIL_DESIGN, SOCIAL_NETWORKS, documentFromText, emailBlockPadding, emailDocumentHtml, hasSignatureRow, renderSalesTemplate, type EmailBlock, type EmailDesign, type EmailDocument, type EmailRow, type SalesTemplate, type SocialLink, type SocialNetwork } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { replaceSignatureFields, signatureRowsFields, type SignatureFields } from '../../lib/signature-fields';
import { initialEmailRows, newEmailBlock } from './EmailBlockWorkspace';
import { emailDesignRows } from './EmailDesignEditor';
import EmailDesignPreview from './EmailDesignPreview';
import EmailImageUpload from './EmailImageUpload';
import EmailTextEditor from './EmailTextEditor';

type BlockType = Exclude<EmailBlock['type'], 'body'>;
type FixedBlock = 'brand' | 'heading' | 'image' | 'button' | 'body';
type LayoutHistory = { design: EmailDesign | undefined; body?: string };
type LiveSize = { id: string; width?: number; height?: number; spacerHeight?: number; space?: number; iconSize?: number; padTop?: number; padLeft?: number; padRight?: number; previous?: { id: string; padBottom: number; height?: number } };
const CANVAS_DRAG_TYPE = 'application/x-crm-email-canvas';
const RESIZE_HANDLES = [
  { mode: 'n', label: 'Drag to move up or down', className: 'left-1/2 -top-1.5 h-3 w-8 -translate-x-1/2 cursor-ns-resize' },
  { mode: 's', label: 'Drag to change height', className: 'bottom-[-6px] left-1/2 h-3 w-8 -translate-x-1/2 cursor-ns-resize' },
  { mode: 'e', label: 'Drag to change width from the right', className: 'right-[-6px] top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize' },
  { mode: 'w', label: 'Drag to change width from the left', className: 'left-[-6px] top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize' },
  { mode: 'ne', label: 'Drag top right corner', className: '-right-1.5 -top-1.5 h-3.5 w-3.5 cursor-nesw-resize' },
  { mode: 'nw', label: 'Drag top left corner', className: '-left-1.5 -top-1.5 h-3.5 w-3.5 cursor-nwse-resize' },
  { mode: 'se', label: 'Drag bottom right corner', className: '-bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize' },
  { mode: 'sw', label: 'Drag bottom left corner', className: '-bottom-1.5 -left-1.5 h-3.5 w-3.5 cursor-nesw-resize' },
] as const;
const snap = (value: number, step: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(value / step) * step));
const socialIconStyle = (size: number): React.CSSProperties => ({
  minWidth: size, height: size, lineHeight: `${size}px`, fontSize: Math.max(8, Math.round(size * 0.43)),
  padding: `0 ${Math.round(size / 7)}px`, margin: `0 ${Math.max(2, Math.round(size / 5))}px ${Math.max(2, Math.round(size / 7))}px 0`,
});
const handleLabel = (handle: { mode: string; label: string }, align: string, social = false): string => {
  if (handle.mode === 'se' && social) return 'Drag to make the icons bigger or smaller';
  if (handle.mode.includes('w') && align !== 'center' && align !== 'right') return 'Drag to add space on the left (left-aligned items keep their left edge)';
  if (handle.mode.includes('e') && align === 'right') return 'Drag to add space on the right (right-aligned items keep their right edge)';
  return handle.label;
};

const boundsOf = (element: HTMLElement): HTMLElement | null => element.closest<HTMLElement>('[data-canvas-scroll]') ?? element.closest<HTMLElement>('[data-email-builder]');
const canvasScaleOf = (element: HTMLElement): number => {
  const canvas = element.closest<HTMLElement>('[data-signature-canvas]');
  return canvas && canvas.offsetWidth ? canvas.getBoundingClientRect().width / canvas.offsetWidth : 1;
};

// Keeps a selection toolbar fully inside the scrolling canvas: above its target, else below, else pinned inside the visible part of it.
function FloatingTools({ label, className = '', children }: { label: string; className?: string; children: ReactNode }): JSX.Element {
  const tools = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const place = (): void => {
    const element = tools.current, anchor = element?.parentElement, bounds = element ? boundsOf(element) : null;
    if (!element || !anchor || !bounds) return;
    element.style.top = '0px'; element.style.left = '0px';
    const a = anchor.getBoundingClientRect(), b = bounds.getBoundingClientRect(), t = element.getBoundingClientRect();
    const gap = 4;
    const above = a.top - b.top - gap, below = b.bottom - a.bottom - gap;
    const preferBelow = flipped ? below >= t.height || below >= above : false;
    const top = preferBelow ? Math.min(b.bottom - t.height - gap, a.bottom + gap)
      : above >= t.height ? a.top - t.height - gap
        : below >= t.height ? a.bottom + gap
          : above >= below ? Math.max(b.top + gap, a.top - t.height - gap)
            : Math.min(b.bottom - t.height - gap, a.bottom + gap);
    const left = Math.min(Math.max(a.left, b.left + gap), Math.max(b.left + gap, b.right - t.width - gap));
    const scale = canvasScaleOf(element);
    element.style.top = `${(top - a.top) / scale}px`; element.style.left = `${(left - a.left) / scale}px`;
  };
  useLayoutEffect(() => {
    place();
    const element = tools.current, bounds = element ? boundsOf(element) : null;
    const observer = element && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (element) observer?.observe(element);
    bounds?.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    return () => { observer?.disconnect(); bounds?.removeEventListener('scroll', place); window.removeEventListener('resize', place); };
  });
  return <div ref={tools} role="toolbar" aria-label={label} draggable={false}
    className={`absolute z-50 flex w-max max-w-[min(44rem,calc(100%-8px))] cursor-default flex-wrap items-center gap-1 rounded-lg border border-cui-border bg-white/95 p-1 opacity-90 shadow-panel backdrop-blur-sm transition-opacity hover:opacity-100 focus-within:opacity-100 [@media(pointer:coarse)]:[&_.crm-button]:min-h-11 [@media(pointer:coarse)]:[&_.crm-button]:min-w-11 ${className}`}
    style={{ color: '#263238', fontSize: 12, fontWeight: 400, lineHeight: 1.25, textAlign: 'left', fontFamily: 'Arial, Helvetica, sans-serif' }}
    onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}
    onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    <button type="button" className="crm-button px-2" aria-label={collapsed ? 'Show tools' : 'Hide tools'} title={collapsed ? 'Show tools' : 'Hide tools so you can see behind them'}
      onClick={() => setCollapsed((value) => !value)}><MoreHorizontal size={14} aria-hidden="true" /></button>
    {!collapsed ? <button type="button" className="crm-button px-2" aria-label="Move tools" title={flipped ? 'Move tools above' : 'Move tools below'}
      onClick={() => setFlipped((value) => !value)}>{flipped ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />}</button> : null}
    <div className={collapsed ? 'hidden' : 'contents'}>{children}</div></div>;
}

// A settings panel that opens up or down, and left or right, wherever there is room inside the canvas.
function ToolPopover({ summary, label, title, children, width = 'w-80' }: { summary: ReactNode; label?: string; title?: string; children: ReactNode; width?: string }): JSX.Element {
  const details = useRef<HTMLDetailsElement | null>(null);
  const [placement, setPlacement] = useState<{ up: boolean; right: boolean; max: number }>({ up: false, right: false, max: 320 });
  const measure = (): void => {
    const element = details.current;
    if (!element?.open) return;
    const bounds = boundsOf(element)?.getBoundingClientRect(), anchor = element.getBoundingClientRect();
    if (!bounds) return;
    const scale = canvasScaleOf(element);
    const below = bounds.bottom - anchor.bottom - 12, above = anchor.top - bounds.top - 12;
    const up = below < 240 * scale && above > below;
    const panel = element.querySelector<HTMLElement>('[data-popover-panel]');
    if (panel) {
      panel.style.maxWidth = `${Math.max(200, (bounds.width - 16) / scale)}px`;
      const wide = panel.getBoundingClientRect().width;
      let left = 0;
      if (anchor.left + wide > bounds.right - 8) left = bounds.right - 8 - wide - anchor.left;
      if (anchor.left + left < bounds.left + 8) left = bounds.left + 8 - anchor.left;
      panel.style.left = `${left / scale}px`;
    }
    setPlacement({ up, right: false, max: Math.max(160, Math.floor((up ? above : below) / scale)) });
  };
  useLayoutEffect(() => {
    const element = details.current, bounds = element ? boundsOf(element) : null;
    window.addEventListener('resize', measure); bounds?.addEventListener('scroll', measure, { passive: true });
    return () => { window.removeEventListener('resize', measure); bounds?.removeEventListener('scroll', measure); };
  });
  return <details ref={details} data-canvas-popover className="relative" onToggle={measure}>
    <summary className="crm-button flex cursor-pointer list-none items-center gap-1 px-2 capitalize" aria-label={label} title={title ?? label}>{summary}</summary>
    <div data-popover-panel style={{ maxHeight: placement.max }}
      className={`absolute z-50 ${width} max-w-[calc(100vw-2rem)] overflow-y-auto rounded border border-cui-border bg-cui-panel p-3 text-left shadow-panel ${placement.up ? 'bottom-full mb-1' : 'top-full mt-1'}`}>
      {children}
    </div>
  </details>;
}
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
  try { return <div className="break-words" dangerouslySetInnerHTML={{ __html: emailDocumentHtml(block.document, true) }} />; }
  catch (error) { return <p role="alert" className="text-sm text-cui-danger">{error instanceof Error ? error.message : 'Review this text.'}</p>; }
}

export default function TemplateCanvasEditor({ template, onChange, disabled, onUpload, settings, tags, channelControl, bodyRef, onBodySelection, signatureWorkspace = false, insertTextRef, headerActions }: {
  template: SalesTemplate;
  onChange: (template: SalesTemplate) => void;
  disabled: boolean;
  onUpload: (busy: boolean) => void;
  settings: ReactNode;
  tags: ReactNode;
  channelControl: ReactNode;
  headerActions?: ReactNode;
  bodyRef: (element: HTMLTextAreaElement | null) => void;
  onBodySelection: (element: HTMLTextAreaElement) => void;
  signatureWorkspace?: boolean;
  insertTextRef?: MutableRefObject<((text: string) => void) | null>;
}): JSX.Element {
  const [seedRows] = useState(initialEmailRows);
  const [selectedBlock, setSelectedBlock] = useState<string | null>(null);
  const [fixedBlock, setFixedBlock] = useState<FixedBlock | null>(null);
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  const [targetColumn, setTargetColumn] = useState(0);
  const [preview, setPreview] = useState(false);
  const [signatureFields, setSignatureFields] = useState<SignatureFields | null>(null);
  const [signatureFieldsError, setSignatureFieldsError] = useState('');
  const [mobile, setMobile] = useState(false);
  const [smallView, setSmallView] = useState<'canvas' | 'tools'>('canvas');
  const [error, setError] = useState('');
  const [signatureBusy, setSignatureBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [liveSize, setLiveSize] = useState<LiveSize | null>(null);
  const [liveWidths, setLiveWidths] = useState<{ id: string; widths: number[] } | null>(null);
  const [textToolbar, setTextToolbar] = useState<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<LayoutHistory[]>([]);
  const [future, setFuture] = useState<LayoutHistory[]>([]);
  const rows = template.email_design?.rows ?? seedRows;
  const design = template.email_design;
  useEffect(() => {
    if (!preview || (!signatureWorkspace && !hasSignatureRow(template.email_design?.rows))) return;
    let active = true;
    setSignatureFields(null); setSignatureFieldsError('');
    void workspaceFetch<{ fields: SignatureFields }>('/api/account/signature-settings?source=fields')
      .then((result) => { if (active) setSignatureFields(result.fields); })
      .catch((failure: unknown) => { if (active) setSignatureFieldsError(failure instanceof Error ? failure.message : 'Signature preview could not load.'); });
    return () => { active = false; };
  }, [preview, signatureWorkspace, template.email_design?.rows]);
  const fixed = Boolean(design && !design.rows);
  const row = rows.find((item) => item.id === selectedRow) ?? rows[0];
  const columnIndex = Math.min(targetColumn, row.columns.length - 1);
  const blockLocation = rows.flatMap((item) => item.columns.flatMap((column, index) =>
    column.map((block, position) => ({ row: item, column: index, position, block })))).find((item) => item.block.id === selectedBlock);
  const current = useRef(template);
  const bodyElement = useRef<HTMLTextAreaElement | null>(null);
  const workspace = useRef<HTMLDivElement | null>(null);
  const canvasScroll = useRef<HTMLDivElement | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(0);
  const signatureScale = signatureWorkspace ? Math.max(1, canvasWidth / (mobile ? 360 : 400)) : 1;
  current.current = template;

  useLayoutEffect(() => {
    const element = canvasScroll.current;
    if (!element || !signatureWorkspace) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setCanvasWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [signatureWorkspace]);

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
  const duplicateBlock = (id: string): void => {
    const block = rows.flatMap((item) => item.columns.flat()).find((item) => item.id === id);
    if (disabled || !block || block.type === 'body') return;
    const copy = { ...structuredClone(block), id: crypto.randomUUID() };
    let added = false;
    changeRows(rows.map((item) => ({ ...item, columns: item.columns.map((column) => {
      const at = column.findIndex((value) => value.id === id);
      if (at < 0) return column;
      if (column.length >= 15) return column;
      added = true;
      return [...column.slice(0, at + 1), copy, ...column.slice(at + 1)];
    }) })));
    if (added) setSelectedBlock(copy.id); else setError('Choose a column with fewer than 15 items.');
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
    const height = live?.height ?? (liveSize?.previous?.id === block.id ? liveSize.previous.height : undefined) ?? block.height;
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
    const scale = canvasScaleOf(element);
    const box = element.getBoundingClientRect();
    const column = element.parentElement;
    const columnStyle = column ? window.getComputedStyle(column) : null;
    const columnWidth = column ? column.clientWidth - (parseFloat(columnStyle?.paddingLeft ?? '0') || 0) - (parseFloat(columnStyle?.paddingRight ?? '0') || 0) : box.width / scale;
    const location = rows.flatMap((row) => row.columns.map((column) => ({ column, position: column.findIndex((item) => item.id === block.id) })))
      .find((item) => item.position >= 0);
    const previous = location && location.position > 0 ? location.column[location.position - 1] : undefined;
    const previousBottom = previous ? emailBlockPadding(previous)[2] : 0;
    const previousElement = previous ? element.previousElementSibling : null;
    let previousSlack = 0;
    if (previousElement instanceof HTMLElement && previous?.height) {
      const actualHeight = previousElement.getBoundingClientRect().height;
      const originalMinimum = previousElement.style.minHeight;
      previousElement.style.minHeight = '0px';
      previousSlack = Math.max(0, (actualHeight - previousElement.getBoundingClientRect().height) / scale);
      previousElement.style.minHeight = originalMinimum;
    }
    const start = { x: event.clientX / scale, y: event.clientY / scale, width: box.width / scale, height: box.height / scale, space: Math.max(0, block.space ?? 0) };
    const centered = block.align === 'center', rightAligned = block.align === 'right';
    const widthMode = (mode.includes('e') && !rightAligned) || (mode.includes('w') && (centered || rightAligned));
    const measure = (event: PointerEvent): LiveSize => {
      const move = { clientX: event.clientX / scale, clientY: event.clientY / scale };
      return {
        id: block.id,
        ...(mode.includes('w') && !centered && !rightAligned ? { padLeft: snap(emailBlockPadding(block)[3] + move.clientX - start.x, 1, 0, 60) } : {}),
        ...(mode.includes('e') && rightAligned ? { padRight: snap(emailBlockPadding(block)[1] - (move.clientX - start.x), 1, 0, 60) } : {}),
        ...(widthMode ? { width: snap((start.width + (mode.includes('w') ? -1 : 1) * (move.clientX - start.x) * (centered ? 2 : 1)) / columnWidth * 100, 1, 1, 100) } : {}),
        ...(block.type === 'social' && mode === 'se' ? { iconSize: snap((block.iconSize ?? 28) + ((move.clientX - start.x) + (move.clientY - start.y)) / 2, 1, 14, 48) } : {}),
        ...(mode.includes('s') && block.type !== 'image' && !(block.type === 'social' && mode === 'se') ? block.type === 'spacer'
          ? { spacerHeight: snap((block.spacerHeight ?? 16) + move.clientY - start.y, 1, 0, 600), height: 0 }
          : { height: snap(start.height + move.clientY - start.y, 1, 0, 600) } : {}),
        ...(mode.includes('n') ? (() => {
          const top = emailBlockPadding(block)[0];
          const total = start.space + move.clientY - start.y;
          const padTop = snap(top + Math.min(total, 0), 1, 0, 60);
          const remaining = Math.max(0, -total - top);
          const padBottom = snap(previousBottom - Math.max(0, remaining - previousSlack), 1, 0, 60);
          const height = previous?.height !== undefined
            ? snap(previous.height - Math.min(remaining, previousSlack + previousBottom), 1, 0, 600) : undefined;
          return { space: snap(total, 1, 0, 200), padTop, ...(previous ? { previous: { id: previous.id, padBottom, height } } : {}) };
        })() : {}),
      };
    };
    const stop = (): void => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', stop);
    };
    const move = (value: PointerEvent): void => setLiveSize(measure(value));
    const finish = (value: PointerEvent): void => {
      stop(); setLiveSize(null);
      const { id: _id, previous: neighbour, ...patch } = measure(value);
      changeRows(rows.map((item) => ({ ...item, columns: item.columns.map((column) => column.map((value) =>
        value.id === block.id ? { ...value, ...patch } : value.id === neighbour?.id
          ? { ...value, padBottom: neighbour.padBottom, ...(neighbour.height !== undefined ? { height: neighbour.height } : {}) } : value)) })));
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
      const left = snap((move.clientX - rowBox.left) / rowBox.width * 100 - before, 1, 10, pair - 10);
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
    const created = newEmailBlock(needsBody ? 'body' : type, signatureWorkspace);
    changeRows(rows.map((item) => item.id === rowId ? { ...item, columns: item.columns.map((value, index) => {
      if (index !== column) return value;
      const next = [...value]; next.splice(position ?? next.length, 0, created); return next;
    }) } : item));
    setSelectedRow(rowId); setTargetColumn(column); setSelectedBlock(created.id); setError('');
    if (needsBody) requestAnimationFrame(() => bodyElement.current?.focus());
  };
  const uploadPdf = async (file: File | undefined): Promise<string | null> => {
    if (!file) return null;
    if (file.type !== 'application/pdf' || !file.size || file.size > 4 * 1024 * 1024) { setError('Choose a PDF up to 4 MB.'); return null; }
    onUpload(true); setError('');
    try {
      const form = new FormData(); form.set('file', file, 'document.pdf');
      return (await workspaceFetch<{ document_url: string }>('/api/account/signature-document', { method: 'POST', body: form })).document_url;
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'PDF upload failed.'); return null; }
    finally { onUpload(false); }
  };
  const addPdfButton = async (file: File | undefined): Promise<void> => {
    const href = await uploadPdf(file);
    if (!href || !file) return;
    const created = { ...newEmailBlock('button', signatureWorkspace), href, text: file.name.replace(/\.pdf$/i, '').slice(0, 60) || 'View PDF' };
    changeRows(rows.map((item) => item.id === row.id ? { ...item, columns: item.columns.map((value, index) => index === columnIndex ? [...value, created] : value) } : item));
    setSelectedBlock(created.id);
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
  const insertSignature = (source: 'mine' | 'agency' = 'mine'): void => {
    if (disabled || signatureBusy) return;
    setSignatureBusy(true); setError('');
    void workspaceFetch<{ signature: string; signatureDocument?: EmailDocument; signatureRows?: EmailRow[] }>(source === 'agency' ? '/api/account/signature-settings?source=agency' : '/api/account/signature-settings?source=template').then((account) => {
      if (!account.signature.trim()) { setError(source === 'agency' ? 'Save the agency signature in Settings first.' : 'Create your signature first, then insert it.'); return; }
      const text = account.signatureDocument ?? documentFromText(account.signature);
      const sourceRows = account.signatureRows ?? [{ id: 'signature', background: '#ffffff', columns: [[newEmailBlock('body')]] }];
      const created: EmailRow[] = sourceRows.map((item) => ({
        ...item, id: crypto.randomUUID(), signature: true,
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
  const addColumn = (): void => {
    if (disabled || row.columns.length >= 3) return;
    changeRows(rows.map((item) => item.id === row.id ? { ...item, widths: undefined,
      columns: [...item.columns, []] } : item));
    setSelectedRow(row.id); setSelectedBlock(null); setTargetColumn(row.columns.length);
  };
  const deleteColumn = (rowId: string, index: number): void => {
    const target = rows.find((item) => item.id === rowId);
    if (disabled || !target || target.columns.length < 2) return;
    if (target.columns[index]?.some((block) => block.type === 'body')) { setError('Move the message text to another column before deleting this one.'); return; }
    changeRows(rows.map((item) => item.id === rowId ? { ...item, widths: undefined, columns: item.columns.filter((_, at) => at !== index) } : item));
    setTargetColumn(Math.max(0, index - 1)); setSelectedBlock(null); setError('');
  };
  const selectBlock = (id: string, rowId: string, column: number): void => {
    setSelectedBlock(id); setSelectedRow(rowId); setTargetColumn(column);
  };
  const selectFixed = (block: FixedBlock): void => {
    setFixedBlock(block);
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
        {signatureWorkspace ? <label className="block text-xs">Upload PDF
          <input aria-label="Upload PDF" className="crm-input mt-1" type="file" accept="application/pdf,.pdf" disabled={disabled}
            onChange={(event) => { const input = event.currentTarget; void uploadPdf(input.files?.[0]).then((href) => { if (href) changeBlock({ href }); input.value = ''; }); }} />
        </label> : null}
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
        <label className="block text-xs font-semibold">Icon size ({block.iconSize ?? 28}px)<input aria-label="Icon size" type="range" min={14} max={48} step={1} className="block w-full" value={block.iconSize ?? 28} onChange={(event) => changeBlock({ iconSize: Number(event.target.value) })} /></label>
        <button type="button" className="crm-button" disabled={links.length >= 8} onClick={() => changeBlock({ links: [...links, { network: 'facebook', href: '' }] })}>Add icon</button>
      </div> : null}
    </>;
  };

  const settingsControls = <fieldset disabled={disabled} className="space-y-4">{settings}{!design ? <label className="block text-xs font-semibold">Email layout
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
              }} /></label>}</fieldset>;
  const fixedControls = fixed && design && fixedBlock ? <fieldset disabled={disabled} className="space-y-4">
            <h3 className="font-semibold capitalize">{fixedBlock === 'image' ? 'Banner' : fixedBlock === 'body' ? 'Message' : fixedBlock}</h3>
            {fixedBlock === 'body' ? <p className="text-xs text-cui-muted">Write directly in the email canvas.</p> : null}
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
          </fieldset> : null;
  const blockControls = blockLocation ? <fieldset disabled={disabled} className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold capitalize">{blockLocation.block.type === 'body' ? 'Message' : blockLocation.block.type}</h3>
            </div>
            {itemExtras(blockLocation.block)}
            {blockLocation.block.type === 'image' ? <label className="block text-xs font-semibold">Image description (optional)<input className="crm-input mt-1" maxLength={200} value={blockLocation.block.alt ?? ''} onChange={(event) => changeBlock({ alt: event.target.value })} /></label> : null}
            <div>
              <h4 className="text-sm font-semibold">Size</h4>
              <div className="mt-2 space-y-2">
                <label className="block text-xs">Width ({blockLocation.block.width ?? 100}%)<input type="range" className="block w-full" min={1} max={100} step={1}
                  value={blockLocation.block.width ?? 100} onChange={(event) => changeBlock({ width: Number(event.target.value) })} /></label>
                <label className="block text-xs">{blockLocation.block.type === 'spacer' ? 'Spacer height' : 'Minimum height'} ({blockLocation.block.type === 'spacer' ? blockLocation.block.spacerHeight ?? 16 : blockLocation.block.height ?? 0}px)<input type="range" className="block w-full" min={0} max={600} step={1}
                  value={blockLocation.block.type === 'spacer' ? blockLocation.block.spacerHeight ?? 16 : blockLocation.block.height ?? 0}
                  onChange={(event) => changeBlock(blockLocation.block.type === 'spacer' ? { spacerHeight: Number(event.target.value), height: 0 } : { height: Number(event.target.value) })} /></label>
              </div>
            </div>
            <div>
              <h4 className="text-sm font-semibold">Style</h4>
              <div className="mt-2 grid grid-cols-2 gap-3">
                {(['color', 'background'] as const).map((field) => <label key={field} className="text-xs capitalize">{field}<input type="color" className="block" value={blockLocation.block[field]} onChange={(event) => changeBlock({ [field]: event.target.value })} /></label>)}
                {([['border', 8], ['radius', 40]] as const).map(([field, max]) => <label key={field} className="text-xs capitalize">{field} (px)<input type="number" className="crm-input" min={0} max={max} value={blockLocation.block[field]} onChange={(event) => changeBlock({ [field]: Number(event.target.value) })} /></label>)}
                <label className="text-xs">Space above (px)<input type="number" className="crm-input" min={0} max={200} value={blockLocation.block.space ?? 0}
                  onChange={(event) => changeBlock({ space: Math.min(200, Math.max(0, Math.round(Number(event.target.value) || 0))) })} /></label>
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
            </div>
            <label className="block text-xs font-semibold">Move to column<select className="crm-input mt-1" value=""
              onChange={(event) => { const [rowId, column] = event.target.value.split(':'); if (rowId) moveBlock(blockLocation.block.id, rowId, Number(column)); }}>
              <option value="">Choose destination</option>{rows.flatMap((item, index) => item.columns.map((_, column) =>
                <option key={`${item.id}:${column}`} value={`${item.id}:${column}`}>Row {index + 1}, column {column + 1}</option>))}
            </select></label>
          </fieldset> : null;
  const rowControls = <fieldset disabled={disabled} className="space-y-4">
            <label className="block text-xs font-semibold">Selected column<select className="crm-input mt-1" value={`${row.id}:${columnIndex}`} onChange={(event) => {
              const [rowId, column] = event.target.value.split(':'); setSelectedRow(rowId); setSelectedBlock(null); setTargetColumn(Number(column));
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
                <button type="button" className="crm-button-danger" onClick={() => deleteRow(row.id)}>Delete row</button>
            </div>
</fieldset>;
  const contentPalette = <fieldset disabled={disabled} className="space-y-4">{fixed && design ? <>
            <h3 className="text-sm font-semibold">Edit content</h3>
            <p className="text-xs text-cui-muted">Select an item on the email or choose one below.</p>
            <div className="grid grid-cols-2 gap-2">{([['brand', 'Brand'], ['heading', 'Heading'], ['image', 'Banner'], ['button', 'Button']] as const).map(([id, label]) =>
              <button key={id} type="button" className="crm-button min-h-16" onClick={() => selectFixed(id)}>{label}</button>)}</div>
            <h3 className="text-sm font-semibold">Tags</h3>
            {tags}
            <button type="button" className="crm-button" onClick={() => {
              if (!window.confirm('Convert this fixed design to an editable layout? The layout may look different. Review it before saving.')) return;
              changeFixed({ rows: emailDesignRows(design) }); setFixedBlock(null);
            }}>Convert to editable layout</button>
          </> : <>
            <h3 className="text-sm font-semibold">Add content</h3>
            {!signatureWorkspace && !rows.some((item) => item.columns.some((column) => column.some((value) => value.type === 'body'))) ?
              <p className="text-xs text-cui-danger">Add Text to write the message before saving.</p> : null}
            {!signatureWorkspace ? <p className="text-xs text-cui-muted">Drag content onto the email, or click to add it to the selected column.</p> : null}
            <div className="grid grid-cols-2 gap-2">{blocks.map(({ type, label, icon: Icon }) =>
              <button key={type} type="button" draggable={!disabled} onDragStart={(event) => { event.dataTransfer.setData(CANVAS_DRAG_TYPE, `new:${type}`); setDragging(true); }}
                onDragEnd={() => { setDragging(false); setDropTarget(null); }}
                onClick={() => addBlock(type)} className="relative flex min-h-20 cursor-grab flex-col items-center justify-center gap-2 rounded border border-cui-border text-sm hover:bg-cui-light">
                <GripVertical size={14} className="absolute left-1 top-1 text-cui-muted" aria-hidden="true" />
                <Icon size={20} aria-hidden="true" />{label}</button>)}
              {signatureWorkspace ? <label className={`relative flex min-h-20 flex-col items-center justify-center gap-2 rounded border border-cui-border text-sm hover:bg-cui-light ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
                <FileText size={20} aria-hidden="true" />Add PDF
                <input aria-label="Add PDF" className="sr-only" type="file" accept="application/pdf,.pdf" disabled={disabled}
                  onChange={(event) => { const input = event.currentTarget; void addPdfButton(input.files?.[0]).then(() => { input.value = ''; }); }} />
              </label> : null}</div>
            <h3 className="text-sm font-semibold">Layout</h3>
            <div className="grid grid-cols-3 gap-2">{[1, 2, 3].map((count) =>
              <button key={count} type="button" draggable={!disabled} disabled={rows.length >= 30} aria-label={`${count} ${count === 1 ? 'column' : 'columns'}`}
                title={`Add a row with ${count} ${count === 1 ? 'column' : 'columns'}`}
                onDragStart={(event) => { event.dataTransfer.setData(CANVAS_DRAG_TYPE, `row:${count}`); setDragging(true); }}
                onDragEnd={() => { setDragging(false); setDropTarget(null); }} onClick={() => addRow(count)}
                className="flex h-10 cursor-grab gap-1 rounded border border-cui-border p-1.5 hover:bg-cui-light">
                {Array.from({ length: count }, (_, index) => <span key={index} className="flex-1 rounded-sm bg-cui-border" />)}</button>)}</div>
            <h3 className="text-sm font-semibold">Tags</h3>
            {tags}
            {!signatureWorkspace ? <><h3 className="text-sm font-semibold">Signature</h3>
            <button type="button" className="crm-button flex w-full items-center justify-center gap-2" disabled={disabled || fixed || signatureBusy || hasSignatureRow(rows)}
              onClick={() => insertSignature('mine')}><PenLine size={16} aria-hidden="true" />{hasSignatureRow(rows) ? 'Signature added' : signatureBusy ? 'Inserting...' : 'Insert my signature'}</button>
            <button type="button" className="crm-button flex w-full items-center justify-center gap-2" disabled={disabled || fixed || signatureBusy || hasSignatureRow(rows)}
              onClick={() => insertSignature('agency')}>Insert agency signature</button>
            <p className="text-xs text-cui-muted">Inserts an editable copy. Tags such as agent name fill in for whoever sends.</p></> : null}
</>}</fieldset>;

  return <div ref={workspace} data-email-builder data-selection={Boolean(selectedBlock || selectedRow || fixedBlock)}
    className="flex min-h-0 flex-1 flex-col" onPointerDownCapture={(event) => {
    workspace.current?.querySelectorAll<HTMLDetailsElement>('details[data-canvas-popover][open]').forEach((popover) => {
      if (!popover.contains(event.target as Node)) popover.open = false;
    });
  }} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      const open = workspace.current?.querySelectorAll<HTMLDetailsElement>('details[data-canvas-popover][open]');
      if (open?.length) {
        event.preventDefault(); event.stopPropagation();
        open.forEach((popover) => { popover.open = false; });
        return;
      }
    }
    if (event.key === 'Escape' && (selectedBlock || selectedRow || fixedBlock)) {
      event.preventDefault(); event.stopPropagation();
      if (event.target instanceof HTMLElement) event.target.blur();
      setSelectedBlock(null); setSelectedRow(null); setFixedBlock(null);
    }
    historyKey(event);
  }}>
    <div role="toolbar" aria-label="Canvas editing tools" className="relative z-30 flex flex-wrap items-center gap-2 border-b border-cui-border bg-cui-panel px-3 py-1">
      {channelControl}
      <div role="group" aria-label="Canvas mode" className="crm-tabs">
        <button type="button" className="crm-tab px-2" aria-label="Edit email" aria-pressed={!preview} onClick={() => setPreview(false)}>Edit</button>
        <button type="button" className="crm-tab px-2" aria-pressed={preview} onClick={() => { setPreview(true); setSmallView('canvas'); }}>Preview</button>
      </div>
      <div role="group" aria-label="Canvas width" className="crm-tabs hidden md:flex">
        <button type="button" className="crm-tab" aria-label="Desktop" title="Desktop" aria-pressed={!mobile} onClick={() => setMobile(false)}><Monitor size={16} /></button>
        <button type="button" className="crm-tab" aria-label="Mobile" title="Mobile" aria-pressed={mobile} onClick={() => setMobile(true)}><Smartphone size={16} /></button>
      </div>
      {!preview && !signatureWorkspace ? <ToolPopover summary="Email settings" width="w-80">{settingsControls}</ToolPopover> : null}
      {!preview && fixedBlock ? <ToolPopover key={fixedBlock} summary={`${fixedBlock === 'body' ? 'Message' : fixedBlock} options`}>{fixedControls}</ToolPopover> : null}
      {!fixed ? <div role="group" aria-label="Layout history" className="ml-auto hidden gap-1 md:flex">
        <button type="button" className="crm-button" aria-label="Undo layout" title="Undo layout" disabled={disabled || !history.length} onClick={undo}><Undo2 size={16} /></button>
        <button type="button" className="crm-button" aria-label="Redo layout" title="Redo layout" disabled={disabled || !future.length} onClick={redo}><Redo2 size={16} /></button>
      </div> : null}
      {headerActions ? <div className={fixed ? 'ml-auto' : ''}>{headerActions}</div> : null}
      <div role="group" aria-label="Builder panel" className="md:hidden">
        <button type="button" className="crm-button px-2" aria-label={smallView === 'tools' ? 'Show canvas' : 'Show tools'}
          onClick={() => setSmallView(smallView === 'tools' ? 'canvas' : 'tools')}>
          {smallView === 'tools' ? 'Canvas' : 'Tools'}
        </button>
      </div>
      <details className="relative ml-auto md:hidden">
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
    <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[12rem_minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside aria-label="Email builder tools" className={`${smallView === 'tools' ? 'block' : 'hidden'} min-h-0 overflow-y-auto border-r border-cui-border bg-cui-panel p-3 md:block`}>
        {contentPalette}
      </aside>
      <div ref={canvasScroll} data-canvas-scroll className={`${smallView === 'canvas' ? 'block' : 'hidden'} relative min-h-0 overflow-y-auto bg-cui-body p-2 pb-24 pt-16 md:block md:p-3 md:pb-28 md:pt-24 lg:p-4 lg:pb-28 lg:pt-24`}
        onClick={(event) => { if (event.target === event.currentTarget) { setSelectedBlock(null); setSelectedRow(null); setFixedBlock(null); } }}>
        {preview ? <div className={signatureWorkspace ? 'mx-auto' : 'mx-auto max-w-[640px]'}
          style={signatureWorkspace ? { width: mobile ? 360 : 400, maxWidth: '100%', zoom: signatureScale } : undefined}>
          {(signatureWorkspace || hasSignatureRow(design?.rows)) && !signatureFields ? <p role={signatureFieldsError ? 'alert' : 'status'} className="text-sm">{signatureFieldsError || 'Loading your signature preview...'}</p> :
          <EmailDesignPreview width={mobile ? 'mobile' : 'desktop'} hideWidthControls signatureOnly={signatureWorkspace} includeSignature={!signatureWorkspace} body={signatureWorkspace && signatureFields ? replaceSignatureFields(template.email_body, signatureFields) : renderSalesTemplate(template, 'email', {
            contact_name: 'Contact name', agent_name: 'Agent name', agency_name: 'Your agency',
          }).body} design={design?.rows && signatureFields ? { ...design, rows: signatureWorkspace
            ? signatureRowsFields(design.rows, signatureFields)
            : design.rows.map((item) => item.signature ? signatureRowsFields([item], signatureFields)[0]! : item) } : design} />}
        </div> : fixed && design ? <div aria-label="Editable email canvas" className="mx-auto min-h-96 max-w-[640px] p-3 sm:p-6"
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
        </div> : <div aria-label="Editable email canvas" data-signature-canvas={signatureWorkspace ? '' : undefined} className="mx-auto min-h-96 shadow-card"
          onClick={(event) => { if (event.target === event.currentTarget) { setSelectedBlock(null); setSelectedRow(null); } }}
          onDragOverCapture={(event) => { if (event.dataTransfer.types.includes(CANVAS_DRAG_TYPE)) event.preventDefault(); }}
          onDropCapture={(event) => {
            if (!event.dataTransfer.types.includes(CANVAS_DRAG_TYPE)) return;
            const value = event.dataTransfer.getData(CANVAS_DRAG_TYPE);
            if (value === 'row:1' || value === 'row:2' || value === 'row:3') {
              event.preventDefault(); event.stopPropagation(); addRow(Number(value.slice(4)));
              setDragging(false); setDropTarget(null);
            } else if (!(event.target instanceof Element) || !event.target.closest('[data-email-column]')) {
              event.preventDefault(); event.stopPropagation(); setDragging(false); setDropTarget(null);
            }
          }}
          style={{ width: mobile ? 360 : signatureWorkspace ? 400 : 600, maxWidth: '100%', minWidth: signatureWorkspace ? 0 : 340, zoom: signatureWorkspace ? signatureScale : undefined, background: design?.background_color ?? '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif' }}>
          {rows.map((item, rowIndex) => <div key={item.id} role="group" aria-label={`Row ${rowIndex + 1}`} tabIndex={0}
            className={`relative flex ${selectedRow === item.id && !selectedBlock ? 'outline outline-2 outline-cui-primary' : ''}`}
            onFocus={(event) => { if (event.target === event.currentTarget) { setSelectedRow(item.id); setSelectedBlock(null); } }}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === 'Delete' || event.key === 'Backspace')) {
                event.preventDefault(); event.stopPropagation(); deleteRow(item.id);
              }
            }} style={{ background: item.background }}>
            {selectedRow === item.id && !selectedBlock ? <FloatingTools label="Row tools">
              <button type="button" className="crm-button flex items-center gap-1 px-2" aria-label="Add column" disabled={disabled || item.columns.length >= 3} onClick={addColumn}><Plus size={14} aria-hidden="true" />Column</button>
              <button type="button" className="crm-button flex items-center gap-1 px-2" aria-label="Delete column" disabled={disabled || item.columns.length < 2} onClick={() => deleteColumn(item.id, columnIndex)}><Minus size={14} aria-hidden="true" />Column</button>
              <button type="button" className="crm-button flex items-center gap-1 px-2" aria-label="Add row below" disabled={disabled || rows.length >= 30} onClick={() => addRow(item.columns.length)}><Plus size={14} aria-hidden="true" />Row</button>
              <button type="button" className="crm-button-danger flex items-center gap-1 px-2" aria-label="Delete row" disabled={disabled} onClick={() => deleteRow(item.id)}><Trash2 size={14} aria-hidden="true" />Row</button>
              <ToolPopover label="Row style" summary={<SlidersHorizontal size={14} aria-hidden="true" />} width="w-72">{rowControls}</ToolPopover>
            </FloatingTools> : null}
            {item.columns.map((column, index) => <div key={index} data-email-column role="group" tabIndex={0} aria-label={`Row ${rowIndex + 1} column ${index + 1}`}
              className={`min-w-0 ${dragging ? 'outline outline-1 outline-dashed outline-cui-primary' : ''}`}
              style={{ flex: `${(liveWidths?.id === item.id ? liveWidths.widths : item.widths)?.[index] ?? 1} 1 0%`,
                alignSelf: item.valign === 'middle' ? 'center' : item.valign === 'bottom' ? 'flex-end' : 'stretch',
                ...(item.gap && index < item.columns.length - 1 ? { paddingRight: item.gap } : {}) }}
              onDragOverCapture={(event) => {
                if (!event.dataTransfer.types.includes(CANVAS_DRAG_TYPE)) return;
                event.preventDefault(); event.stopPropagation();
                const element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-email-block-position]') : null;
                const position = element && event.currentTarget.contains(element) ? Number(element.dataset.emailBlockPosition)
                  + (event.clientY >= element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2 ? 1 : 0) : column.length;
                setDropTarget(`${item.id}:${index}:${position}`);
              }} onDropCapture={(event) => {
                if (!event.dataTransfer.types.includes(CANVAS_DRAG_TYPE)) return;
                event.preventDefault(); event.stopPropagation();
                const value = event.dataTransfer.getData(CANVAS_DRAG_TYPE);
                const element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-email-block-position]') : null;
                const position = element && event.currentTarget.contains(element) ? Number(element.dataset.emailBlockPosition)
                  + (event.clientY >= element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2 ? 1 : 0) : column.length;
                if (value.startsWith('new:')) {
                  const type = blocks.find((item) => item.type === value.slice(4))?.type;
                  if (type) addBlock(type, item.id, index, position);
                } else if (value.startsWith('block:')) moveBlock(value.slice(6), item.id, index, position);
                setDragging(false); setDropTarget(null);
              }} onFocus={(event) => { if (event.target === event.currentTarget) { setSelectedRow(item.id); setSelectedBlock(null); setTargetColumn(index); } }}
              onClick={(event) => { if (event.target === event.currentTarget) { setSelectedRow(item.id); setSelectedBlock(null); setTargetColumn(index); } }}>
              {column.length === 0 ? <button type="button" className="min-h-16 w-full border border-dashed border-cui-border text-xs text-cui-muted"
                onKeyDown={(event) => {
                  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); deleteRow(item.id); }
                }}
                onClick={() => { setSelectedBlock(null); setSelectedRow(item.id); setTargetColumn(index); }}>Drop content here</button> : null}
              {column.map((itemBlock, position) => <div key={itemBlock.id} data-email-block-position={position}
                tabIndex={0} role="group" aria-label={itemBlock.type === 'body' ? 'Message' : itemBlock.type}
                draggable={!disabled && itemBlock.type !== 'body'}
                onDragStart={(event) => {
                  if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,button'))) return;
                  event.stopPropagation(); event.dataTransfer.setData(CANVAS_DRAG_TYPE, `block:${itemBlock.id}`); setDragging(true);
                }}
                onDragEnd={() => { setDragging(false); setDropTarget(null); }}
                onFocus={(event) => { if (event.target === event.currentTarget) selectBlock(itemBlock.id, item.id, index); }}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && itemBlock.type !== 'body') {
                    event.preventDefault();
                    changeBlock({ space: Math.min(200, Math.max(0, (itemBlock.space ?? 0) + (event.key === 'ArrowDown' ? 1 : -1) * (event.shiftKey ? 10 : 1))) });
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
                  const live = liveSize?.id === itemBlock.id ? liveSize : null;
                  return `${live?.padTop ?? top}px ${live?.padRight ?? right}px ${liveSize?.previous?.id === itemBlock.id ? liveSize.previous.padBottom : bottom}px ${live?.padLeft ?? left}px`;
                })(), textAlign: itemBlock.align, color: itemBlock.color, background: itemBlock.background,
                  ...sizeStyle(itemBlock),
                  border: `${itemBlock.border}px solid ${itemBlock.color}`, borderRadius: itemBlock.radius,
                  boxShadow: dropTarget === `${item.id}:${index}:${position}` ? 'inset 0 4px #20a8d8'
                    : dropTarget === `${item.id}:${index}:${position + 1}` && position === column.length - 1 ? 'inset 0 -4px #20a8d8' : undefined }}>
                <span draggable={!disabled} role="img" aria-label={`Drag ${itemBlock.type}`} title="Drag to move"
                  className={`absolute -left-3 top-1 z-50 cursor-grab rounded border border-cui-border bg-cui-panel p-1 text-cui-muted group-hover:opacity-100 group-focus-within:opacity-100 ${selectedBlock === itemBlock.id ? 'opacity-100' : 'opacity-0'}`}
                  onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.setData(CANVAS_DRAG_TYPE, `block:${itemBlock.id}`); setDragging(true); }}
                  onDragEnd={() => { setDragging(false); setDropTarget(null); }}><GripVertical size={14} /></span>
                {selectedBlock === itemBlock.id && !preview ? <FloatingTools label={`${itemBlock.type === 'body' ? 'Message' : itemBlock.type} tools`}>
                  {itemBlock.type === 'text' ? <div ref={setTextToolbar} className="min-w-0 basis-full" /> : null}
                  <ToolPopover title="Settings" summary={<><SlidersHorizontal size={14} aria-hidden="true" />{itemBlock.type === 'body' ? 'Message' : itemBlock.type}</>}>{blockControls}</ToolPopover>
                  <ToolPopover label="Row and column layout" summary={<LayoutGrid size={14} aria-hidden="true" />} width="w-72">{rowControls}</ToolPopover>
                  <button type="button" className="crm-button px-2" aria-label="Move up" title="Move up" disabled={disabled || position === 0} onClick={() => moveBlock(itemBlock.id, item.id, index, position - 1)}><ArrowUp size={14} /></button>
                  <button type="button" className="crm-button px-2" aria-label="Move down" title="Move down" disabled={disabled || position === column.length - 1} onClick={() => moveBlock(itemBlock.id, item.id, index, position + 2)}><ArrowDown size={14} /></button>
                  {itemBlock.type !== 'body' ? <>
                    <button type="button" className="crm-button px-2" aria-label="Duplicate" title="Duplicate" disabled={disabled} onClick={() => duplicateBlock(itemBlock.id)}><Copy size={14} /></button>
                  </> : null}
                  <button type="button" className="crm-button px-2" aria-label="Delete" title="Delete" disabled={disabled} onClick={() => deleteBlock(itemBlock.id)}><Trash2 size={14} /></button>
                </FloatingTools> : null}
                {itemBlock.type === 'body' ? bodyInput : null}
                {itemBlock.type === 'text' ? selectedBlock === itemBlock.id
                  ? <EmailTextEditor key={itemBlock.id} inline compact label="Text" disabled={disabled}
                    toolbarTarget={textToolbar} insertTextRef={signatureWorkspace ? insertTextRef : undefined}
                    value={itemBlock.document} onChange={(document) => changeBlock({ document })} />
                  : <BlockText block={itemBlock} /> : null}
                {itemBlock.type === 'image' ? itemBlock.url ? <img src={itemBlock.url} alt={itemBlock.alt ?? ''} className="block h-auto w-full" style={{ borderRadius: itemBlock.radius }} /> : <p className="py-5 text-center text-sm text-cui-muted">Select to upload an image</p> : null}
                {itemBlock.type === 'button' ? <span className="inline-block px-5 py-3 font-bold" style={{ color: itemBlock.color, background: itemBlock.background, borderRadius: itemBlock.radius }}>{itemBlock.text}</span> : null}
                {itemBlock.type === 'social' ? (itemBlock.links?.length ? itemBlock.links.map((link, linkIndex) => <span key={linkIndex} title={SOCIAL_NETWORKS[link.network].label}
                  className="inline-block rounded-full text-center font-bold text-white"
                  style={{ background: SOCIAL_NETWORKS[link.network].color, ...socialIconStyle(liveSize?.id === itemBlock.id && liveSize.iconSize !== undefined ? liveSize.iconSize : itemBlock.iconSize ?? 28) }}>{SOCIAL_NETWORKS[link.network].mark}</span>)
                  : <p className="py-3 text-center text-sm text-cui-muted">Select to add social icons</p>) : null}
                {itemBlock.type === 'divider' ? <hr style={{ margin: 0, border: 0, borderTop: `1px solid ${itemBlock.color}` }} /> : null}
                {itemBlock.type === 'spacer' ? <div style={{ height: liveSize?.id === itemBlock.id ? liveSize.spacerHeight ?? itemBlock.spacerHeight ?? 16 : itemBlock.spacerHeight ?? 16 }} /> : null}
                {selectedBlock === itemBlock.id ? RESIZE_HANDLES.filter((handle) => !(itemBlock.type === 'image' && handle.mode === 's')).map((handle) => <span key={handle.mode} role="separator"
                  aria-label={handleLabel(handle, itemBlock.align, itemBlock.type === 'social')} title={handleLabel(handle, itemBlock.align, itemBlock.type === 'social')}
                  className={`absolute z-40 touch-none rounded-full border-2 border-cui-primary bg-white shadow [@media(pointer:coarse)]:scale-125 [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-3 [@media(pointer:coarse)]:after:content-[''] ${handle.className}`}
                  onPointerDown={(event) => startDrag(event, itemBlock, handle.mode)} />) : null}
              </div>)}
            </div>)}
            {selectedRow === item.id && item.columns.length > 1 ? item.columns.slice(1).map((_, offset) => {
              const widths = (liveWidths?.id === item.id ? liveWidths.widths : item.widths) ?? item.columns.map(() => 100 / item.columns.length);
              return <span key={offset} role="separator" aria-orientation="vertical" aria-label={`Drag to resize columns ${offset + 1} and ${offset + 2}`} title="Drag to resize columns"
                className="absolute inset-y-0 z-30 flex w-4 -translate-x-1/2 cursor-col-resize touch-none items-center justify-center [@media(pointer:coarse)]:w-8"
                style={{ left: `${widths.slice(0, offset + 1).reduce((sum, value) => sum + value, 0)}%` }}
                onPointerDown={(event) => startColumnDrag(event, item, offset + 1)}><span className="pointer-events-none h-full w-0.5 bg-cui-primary" /><span className="pointer-events-none absolute h-8 w-3 rounded-full border-2 border-cui-primary bg-white shadow" /></span>;
            }) : null}
          </div>)}
        </div>}
      </div>
    </div>
  </div>;
}
