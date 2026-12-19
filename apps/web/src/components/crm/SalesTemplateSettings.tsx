'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { MoreHorizontal, X } from 'lucide-react';
import { SALES_CATEGORIES, SALES_FIELDS, SALES_TEMPLATES, renderSalesTemplate, salesTemplateErrors, type SalesTemplate } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { Card, CardHeader, CardBody } from '../ui/Card';
import TemplateCanvasEditor from './TemplateCanvasEditor';
import TemplateSendPanel from './TemplateSendPanel';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';

const control = 'crm-input mt-1';
type TagTarget = 'subject' | 'email_body' | 'sms_body';
export default function SalesTemplateSettings({ showChooser = false, onUse }: {
  showChooser?: boolean; onUse?: (template: SalesTemplate) => void;
}): JSX.Element {
  const [rows, setRows] = useState<SalesTemplate[]>([]);
  const [selected, setSelected] = useState<SalesTemplate | null>(null);
  const [canManage, setCanManage] = useState(false), [busy, setBusy] = useState(false);
  const [canArchive, setCanArchive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [baseline, setBaseline] = useState('');
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState<'email' | 'sms'>('email');
  const [sending, setSending] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [tagTarget, setTagTarget] = useState<TagTarget>('email_body');
  const fields = useRef<Partial<Record<TagTarget, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const selections = useRef<Partial<Record<TagTarget, { start: number; end: number }>>>({});
  const focusFrame = useRef<number | null>(null);
  const dirty = Boolean(selected && JSON.stringify(selected) !== baseline);
  useUnsavedChanges(dirty);
  const load = useCallback(async () => {
    const data = await workspaceFetch<{ templates: SalesTemplate[]; canManage: boolean; canArchive: boolean }>('/api/sales-templates');
    setRows(data.templates); setCanManage(data.canManage); setCanArchive(data.canArchive);
  }, []);
  useEffect(() => { void load().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Templates could not be loaded.')); }, [load]);
  const choose = (template: SalesTemplate | null): void => {
    if (dirty && !window.confirm('Discard unsaved template changes?')) return;
    setSelected(template); setBaseline(JSON.stringify(template)); setError(''); setNotice('');
    setChannel('email'); setSending(false); setTagTarget('email_body'); selections.current = {};
  };
  const save = async (): Promise<SalesTemplate | null> => {
    if (!selected || busy || uploading || !canManage) return null;
    const errors = salesTemplateErrors(selected);
    if (errors.length) { setError(errors.join(' ')); return null; }
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await workspaceFetch<SalesTemplate>('/api/sales-templates', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selected) });
      setSelected(saved); setBaseline(JSON.stringify(saved)); await load(); setNotice(`Saved in CRM - version ${saved.revision}.`);
      return saved;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Template could not be saved.');
      return null;
    } finally { setBusy(false); }
  };
  const rememberSelection = (target: TagTarget, element: HTMLInputElement | HTMLTextAreaElement): void => {
    if (focusFrame.current !== null) { cancelAnimationFrame(focusFrame.current); focusFrame.current = null; }
    setTagTarget(target);
    selections.current[target] = { start: element.selectionStart ?? element.value.length, end: element.selectionEnd ?? element.value.length };
  };
  const insertTag = (field: string): void => {
    if (!selected || !SALES_FIELDS.some((value) => value === field)) return;
    const text = selected[tagTarget], selection = selections.current[tagTarget] ?? { start: text.length, end: text.length };
    const token = `{{${field}}}`, next = text.slice(0, selection.start) + token + text.slice(selection.end);
    const limit = tagTarget === 'email_body' ? 10000 : 1000;
    if (next.length > limit) { setError(`This tag would exceed the ${limit}-character limit.`); return; }
    const position = selection.start + token.length;
    setSelected({ ...selected, [tagTarget]: next }); setError('');
    selections.current[tagTarget] = { start: position, end: position };
    const active = document.activeElement;
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      focusFrame.current = null;
      if (document.activeElement !== active) return;
      fields.current[tagTarget]?.focus(); fields.current[tagTarget]?.setSelectionRange(position, position);
    });
  };
  const sampleFacts = {
    contact_name: 'Contact name', agent_name: 'Agent name', agency_name: 'Your agency',
  };
  const smsPreview = selected ? renderSalesTemplate(selected, 'sms', sampleFacts) : null;
  const visibleRows = rows.filter((row) => `${row.name} ${row.category}`.toLowerCase().includes(search.toLowerCase()));
  const channelControl = <div role="group" aria-label="Template channel" className="crm-tabs">
    <button type="button" className="crm-tab px-2" aria-pressed={channel === 'email'} onClick={() => { setChannel('email'); setTagTarget('email_body'); }}>Email</button>
    <button type="button" className="crm-tab px-2" aria-pressed={channel === 'sms'} onClick={() => { setChannel('sms'); setTagTarget('sms_body'); }}>Text</button>
  </div>;
  return <Card><CardHeader>{onUse ? 'Campaign email designs' : 'Template library'}</CardHeader><CardBody>
    <div className="space-y-3">
      {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-sm text-green-800">{notice}</p> : null}
      <div className="flex flex-wrap gap-3">
        {showChooser ? <label className="min-w-0 flex-1 text-xs font-semibold">Saved CRM templates
          <select aria-label="Saved CRM templates" className={control} disabled={busy || uploading} value={selected?.id ?? ''}
            onChange={(event) => choose(rows.find((row) => row.id === event.target.value) ?? null)}>
            <option value="">Choose a template</option>
            {rows.map((row) => <option key={row.id} value={row.id}>{row.name}{row.archived ? ' (archived)' : ''}</option>)}
          </select>
        </label> : null}
        {canManage ? <button type="button" disabled={busy || uploading} className="self-end rounded border border-cui-primary px-3 py-2 text-sm text-cui-primary"
          onClick={() => choose({ id: `custom_${crypto.randomUUID().replace(/-/g, '')}`, name: '', category: 'First contact',
            subject: '', email_body: '', sms_body: '', archived: false, revision: 0, builtin: false })}>New template</button> : null}
        <button type="button" disabled={busy || uploading} className="self-end text-sm text-cui-primary underline" onClick={() => {
          if (dirty && !window.confirm('Reload saved templates and discard unsaved changes?')) return;
          setSelected(null); setBaseline(''); void load().then(() => setError('')).catch((failure: unknown) => setError(String(failure)));
        }}>Reload saved templates</button>
      </div>
      {!canManage ? <p className="text-xs text-cui-muted">Editing shared templates requires the reusable content editing permission.</p> : null}
      <label className="block text-xs font-semibold">Search templates
        <input className={control} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name or category" />
      </label>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {visibleRows.map((row) => <button key={row.id} type="button" className="rounded border border-cui-border p-3 text-left hover:bg-cui-light"
          disabled={busy || uploading} onClick={() => choose(row)}>
          <span className="block text-sm font-semibold">{row.name}</span>
          <span className="text-xs text-cui-muted">{row.category}{row.archived ? ' · Archived' : ''}</span>
        </button>)}
      </div>
      {!visibleRows.length ? <p className="text-sm text-cui-muted">No templates match your search.</p> : null}
      <Dialog.Root open={Boolean(selected)} onOpenChange={(open) => { if (!open && !busy && !uploading && !sendBusy) choose(null); }}>
      {selected ? <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-slate-950/60" />
        <Dialog.Content className="crm-shell fixed inset-2 z-[101] flex flex-col overflow-hidden rounded-lg border border-cui-border bg-cui-panel text-cui-text shadow-panel sm:inset-6"
          onEscapeKeyDown={(event) => {
            const builder = event.target instanceof Element ? event.target.closest('[data-email-builder]') : null;
            if (builder?.getAttribute('data-selection') === 'true' || builder?.querySelector('details[data-canvas-popover][open]')) event.preventDefault();
          }}>
        <div className="flex items-center gap-2 border-b border-cui-border px-3 py-2">
          <div className="min-w-0 flex-1 sm:max-w-xs"><Dialog.Title className="sr-only">{selected.name || 'New template'}</Dialog.Title>
            <label className="sr-only" htmlFor="studio-template-name">Template name</label>
            <input id="studio-template-name" aria-label="Template name" className="crm-input font-semibold" placeholder="Template name" maxLength={150}
              disabled={busy || uploading || !canManage} value={selected.name} onChange={(event) => setSelected({ ...selected, name: event.target.value })} />
            <Dialog.Description className="text-xs text-cui-muted">{dirty ? 'Unsaved changes' : selected.revision === 0 && !selected.builtin ? 'New template' : 'Saved template'}</Dialog.Description></div>
          <div className="ml-auto flex items-center gap-2">
            {canManage ? <details className="relative">
              <summary className="crm-button cursor-pointer list-none" aria-label="More template actions" title="More template actions"><MoreHorizontal size={16} /></summary>
              <div className="absolute right-0 top-full z-10 mt-1 rounded border border-cui-border bg-cui-panel p-1 shadow-panel">
              <button type="button" disabled={busy || uploading} className="crm-button whitespace-nowrap" onClick={(event) => {
              setSelected({ ...selected, id: `custom_${crypto.randomUUID().replace(/-/g, '')}`, name: `${selected.name.slice(0, 145)} copy`,
                revision: 0, builtin: false, archived: false });
              setBaseline(''); setError(''); setNotice('');
              event.currentTarget.closest('details')?.removeAttribute('open');
            }}>Duplicate</button></div></details> : null}
            {channel === 'email' && !sending ? <button type="button" className="crm-button" disabled={busy || uploading}
              onClick={() => { void (dirty ? save() : Promise.resolve(selected)).then((ok) => { if (ok) setSending(true); }); }}>Send</button> : null}
            {onUse && !sending ? <button type="button" className="crm-button" disabled={busy || uploading}
              onClick={() => { void (dirty ? save() : Promise.resolve(selected)).then((saved) => { if (saved) onUse(saved); }); }}>Use in campaign</button> : null}
            {canManage && !sending ? <button type="submit" form="sales-template-editor" aria-label="Save template" disabled={busy || uploading} className="crm-button crm-button-primary">{busy ? 'Saving...' : 'Save'}</button> : null}
            <button type="button" className="crm-button" disabled={busy || uploading || sendBusy} onClick={() => choose(null)} aria-label="Close template editor" title="Close template editor"><X size={16} /></button>
          </div>
        </div>
        {error ? <p role="alert" className="border-b border-cui-border px-4 py-2 text-sm text-cui-danger">{error}</p> : null}
        {notice ? <p role="status" className="border-b border-cui-border px-4 py-2 text-sm text-green-800">{notice}</p> : null}
        {sending ? <TemplateSendPanel template={selected} saved={rows.find((item) => item.id === selected.id)} onClose={() => setSending(false)} onBusy={setSendBusy} /> : <form onSubmit={(event) => {
        event.preventDefault();
        void save();
      }} id="sales-template-editor" className="flex min-h-0 flex-1 flex-col">
        {channel === 'email' ? <TemplateCanvasEditor key={selected.id} template={selected} channelControl={channelControl}
          disabled={busy || uploading || !canManage} onUpload={setUploading}
          onChange={(next) => setSelected((current) => current?.id === next.id ? next : current)}
          bodyRef={(element) => { fields.current.email_body = element; }}
          onBodySelection={(element) => rememberSelection('email_body', element)}
          tags={<div className="flex flex-wrap gap-1" aria-label="Insert tag">{SALES_FIELDS.map((field) =>
            <button key={field} type="button" className="crm-button px-2 text-xs capitalize" onClick={() => insertTag(field)}>{field.replace(/_/g, ' ')}</button>)}</div>}
          settings={<>
            <label className="block text-xs font-semibold">Email subject<input maxLength={1000} className={control} value={selected.subject}
              ref={(element) => { fields.current.subject = element; }} onFocus={(event) => rememberSelection('subject', event.currentTarget)}
              onSelect={(event) => rememberSelection('subject', event.currentTarget)} onBlur={(event) => rememberSelection('subject', event.currentTarget)}
              onChange={(event) => setSelected({ ...selected, subject: event.target.value })} /></label>
            <label className="block text-xs font-semibold">Sales category<select className={control} value={selected.category}
              onChange={(event) => { const category = SALES_CATEGORIES.find((value) => value === event.target.value); if (category) setSelected({ ...selected, category }); }}>
              {SALES_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={selected.archived}
              disabled={!canArchive && !rows.find((row) => row.id === selected.id)?.archived}
              onChange={(event) => setSelected({ ...selected, archived: event.target.checked })} />Archived (hidden from composers)</label>
            {selected.builtin ? <button type="button" className="text-sm text-cui-primary underline" onClick={() => {
              const starter = SALES_TEMPLATES.find((row) => row.id === selected.id);
              if (starter && window.confirm('Restore built-in content in this editor? Save to keep the change.')) setSelected({ ...starter, revision: selected.revision });
            }}>Reset to built-in</button> : null}
            <p className="text-xs text-cui-muted">A subject, email body and text version are currently required to save.</p>
            <label className="block text-xs font-semibold">Insert tag into {tagTarget === 'subject' ? 'email subject' : 'message'}
              <select aria-label="Insert merge field" className="crm-input mt-1" value="" onChange={(event) => insertTag(event.target.value)}>
                <option value="">Choose a tag</option>{SALES_FIELDS.map((field) => <option key={field} value={field}>{field.replace(/_/g, ' ')}</option>)}</select></label>
          </>} />
          : <><div className="border-b border-cui-border px-3 py-1">{channelControl}</div><div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(22rem,1fr)_minmax(0,40rem)]">
            <fieldset disabled={busy || uploading || !canManage} className="space-y-3 border-r border-cui-border p-4">
              <label className="block text-xs font-semibold">Short SMS version<textarea rows={6} maxLength={1000} className={control} value={selected.sms_body}
                ref={(element) => { fields.current.sms_body = element; }} onFocus={(event) => rememberSelection('sms_body', event.currentTarget)}
                onSelect={(event) => rememberSelection('sms_body', event.currentTarget)} onBlur={(event) => rememberSelection('sms_body', event.currentTarget)}
                onChange={(event) => setSelected({ ...selected, sms_body: event.target.value })} /></label>
              <label className="block text-xs font-semibold">Insert tag into SMS<select aria-label="Insert merge field" className="crm-input mt-1" value="" onChange={(event) => insertTag(event.target.value)}>
                <option value="">Choose a tag</option>{SALES_FIELDS.map((field) => <option key={field} value={field}>{field.replace(/_/g, ' ')}</option>)}</select></label>
              <p className="text-xs text-cui-muted">Text drafts only. Sending requires a connected outbound provider.</p>
            </fieldset>
            <div className="bg-cui-body p-4"><h3 className="font-semibold">Text preview</h3><p className="mt-2 whitespace-pre-wrap">{smsPreview?.body}</p>
              {smsPreview?.missing.length ? <p className="text-xs text-cui-muted">Details required: {smsPreview.missing.join(', ')}</p> : null}</div>
          </div></>}
      </form>}
      </Dialog.Content></Dialog.Portal> : null}
      </Dialog.Root>
    </div>
  </CardBody></Card>;
}
