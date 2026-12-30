'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, FileText, Plus, Star, Trash2 } from 'lucide-react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { invalidateCarrierPortals } from '../../lib/carrier-portal-client';
import {
  CARRIER_CATEGORIES, carrierCategoryLabel, carrierInitials,
  type CarrierAudience, type CarrierCategory, type CarrierPlatform, type CarrierPortalResponse, type CarrierProducerCode,
} from '../../lib/carrier-portals';
import { Card, CardBody, CardHeader } from '../ui/Card';

interface FormState {
  id: string | null; name: string; aliases: string; audience: CarrierAudience; category: CarrierCategory; portal_url: string; logo_url: string;
  description: string; lines_of_business: string; states: string; agency_code: string; support_name: string;
  support_email: string; support_phone: string; active: boolean; default_pinned: boolean; sort_order: string;
  producer_codes: CarrierProducerCode[];
}

const emptyForm = (): FormState => ({
  id: null, name: '', aliases: '', audience: 'staff', category: 'carrier', portal_url: '', logo_url: '', description: '',
  lines_of_business: '', states: '', agency_code: '', support_name: '', support_email: '',
  support_phone: '', active: true, default_pinned: false, sort_order: '0', producer_codes: [],
});

function formFor(platform: CarrierPlatform): FormState {
  return {
    id: platform.id, name: platform.name, aliases: platform.aliases.join(', '), audience: platform.audience,
    category: platform.category, portal_url: platform.portal_url,
    logo_url: platform.logo_url ?? '', description: platform.description ?? '',
    lines_of_business: platform.lines_of_business.join(', '), states: platform.states.join(', '),
    agency_code: platform.agency_code ?? '', support_name: platform.support_name ?? '',
    support_email: platform.support_email ?? '', support_phone: platform.support_phone ?? '',
    active: platform.active, default_pinned: platform.default_pinned, sort_order: String(platform.sort_order),
    producer_codes: platform.producer_codes,
  };
}

export default function CarrierPlatformSettings(): JSX.Element {
  const [data, setData] = useState<CarrierPortalResponse | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await workspaceFetch<CarrierPortalResponse>('/api/carrier-portals');
      setData(next);
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Carrier platforms could not be loaded.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async (): Promise<void> => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await workspaceFetch<{ id: string }>('/api/carrier-portals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          ...form, id: form.id ?? undefined,
          aliases: form.aliases.split(',').map((item) => item.trim()).filter(Boolean),
          lines_of_business: form.lines_of_business.split(',').map((item) => item.trim()).filter(Boolean),
          states: form.states.split(',').map((item) => item.trim()).filter(Boolean),
          sort_order: Number(form.sort_order || 0),
        }),
      });
      invalidateCarrierPortals();
      await load();
      setForm((current) => ({ ...current, id: result.id }));
      setNotice('Platform saved.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Platform could not be saved.');
    } finally { setBusy(false); }
  };

  const remove = async (): Promise<void> => {
    if (!form.id || !window.confirm(`Remove ${form.name}?`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await workspaceFetch('/api/carrier-portals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', platform_id: form.id }),
      });
      invalidateCarrierPortals();
      setForm(emptyForm()); setNotice('Platform removed.'); await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Carrier could not be removed.');
    } finally { setBusy(false); }
  };

  const upload = async (file: File): Promise<void> => {
    if (!form.id) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const payload = new FormData();
      payload.set('file', file);
      const response = await fetch(`/api/carrier-portals/${form.id}/documents`, { method: 'POST', body: payload });
      const body = await response.json() as { message?: string };
      if (!response.ok) throw new Error(body.message ?? 'Document upload failed.');
      if (fileInput.current) fileInput.current.value = '';
      await load(); setNotice('Document uploaded.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Document upload failed.');
    } finally { setBusy(false); }
  };

  const removeDocument = async (documentId: string): Promise<void> => {
    if (!window.confirm('Remove this carrier document?')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/carrier-portals/documents/${documentId}`, { method: 'DELETE' });
      const body = await response.json() as { message?: string };
      if (!response.ok) throw new Error(body.message ?? 'Document removal failed.');
      await load(); setNotice('Document removed.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Document removal failed.');
    } finally { setBusy(false); }
  };

  const selected = data?.platforms.find((platform) => platform.id === form.id);
  if (loading && !data) return <p className="text-sm text-cui-muted">Loading carrier platforms…</p>;
  if (data?.manager === false) return <p role="alert" className="text-sm text-cui-danger">Carrier platform management is unavailable.</p>;

  return <div className="space-y-4">
    {error && <p role="alert" className="text-sm text-cui-danger">{error} <button type="button" className="underline" onClick={() => void load()}>Retry</button></p>}
    {notice && <p role="status" className="text-sm text-cui-success">{notice}</p>}
    <div className="grid gap-4 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,2.2fr)]">
      <Card>
        <CardHeader actions={<button type="button" className="text-sm font-semibold text-cui-primary" disabled={busy}
          onClick={() => setForm(emptyForm())}><Plus className="mr-1 inline h-4 w-4" />Add</button>}>Carriers & platforms</CardHeader>
        <CardBody className="space-y-2">
          {!data?.platforms.length && <p className="text-sm text-cui-muted">No platforms configured.</p>}
          {data?.platforms.map((platform) => <button key={platform.id} type="button"
            aria-pressed={form.id === platform.id} onClick={() => setForm(formFor(platform))}
            className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition ${
              form.id === platform.id ? 'border-cui-primary bg-cyan-50' : 'border-cui-border hover:bg-cui-light'
            }`}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white border border-cui-border">
              {platform.logo_url ? <img src={platform.logo_url} alt="" className="h-8 w-8 object-contain" /> : <span className="text-xs font-bold text-cui-primary">{carrierInitials(platform.name)}</span>}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-cui-text">{platform.name}</span>
              <span className="block text-xs text-cui-muted">{carrierCategoryLabel(platform.category)}{platform.audience === 'managers' ? ' · Managers only' : ''}{platform.active ? '' : ' · Inactive'}</span>
            </span>
            {platform.default_pinned && <Star className="h-4 w-4 fill-amber-400 text-amber-500" />}
          </button>)}
        </CardBody>
      </Card>
      <Card>
        <CardHeader actions={form.id && form.portal_url ? <a href={form.portal_url} target="_blank" rel="noreferrer"
          className="text-sm font-semibold text-cui-primary">Open <ExternalLink className="inline h-4 w-4" /></a> : undefined}>
          {form.id ? 'Edit platform' : 'Add platform'}
        </CardHeader>
        <CardBody>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <label className="text-sm font-semibold md:col-span-2">Name<input required maxLength={120} className="crm-input mt-1" value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Also known as<input className="crm-input mt-1" placeholder="Carrier names used on policies, separated by commas"
              value={form.aliases} onChange={(event) => setForm({ ...form, aliases: event.target.value })} /></label>
            <label className="text-sm font-semibold">Category<select className="crm-input mt-1" value={form.category}
              onChange={(event) => setForm({ ...form, category: event.target.value as CarrierCategory })}>
              {CARRIER_CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label className="text-sm font-semibold">Visible to<select className="crm-input mt-1" value={form.audience}
              onChange={(event) => setForm({ ...form, audience: event.target.value === 'managers' ? 'managers' : 'staff' })}>
              <option value="staff">All staff</option>
              <option value="managers">Managers only</option>
            </select></label>
            <label className="text-sm font-semibold">Sort order<input type="number" min={0} max={10000} className="crm-input mt-1"
              value={form.sort_order} onChange={(event) => setForm({ ...form, sort_order: event.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Portal URL<input required type="url" className="crm-input mt-1"
              value={form.portal_url} onChange={(event) => setForm({ ...form, portal_url: event.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Logo URL<input type="url" className="crm-input mt-1"
              value={form.logo_url} onChange={(event) => setForm({ ...form, logo_url: event.target.value })} /></label>
            <label className="text-sm font-semibold">Lines of business<input className="crm-input mt-1" placeholder="Auto, Home, Commercial"
              value={form.lines_of_business} onChange={(event) => setForm({ ...form, lines_of_business: event.target.value })} /></label>
            <label className="text-sm font-semibold">States<input className="crm-input mt-1" placeholder="AZ, CA"
              value={form.states} onChange={(event) => setForm({ ...form, states: event.target.value })} /></label>
            <label className="text-sm font-semibold">Agency code<input className="crm-input mt-1" value={form.agency_code}
              onChange={(event) => setForm({ ...form, agency_code: event.target.value })} /></label>
            <label className="text-sm font-semibold">Support name<input className="crm-input mt-1" value={form.support_name}
              onChange={(event) => setForm({ ...form, support_name: event.target.value })} /></label>
            <label className="text-sm font-semibold">Support email<input type="email" className="crm-input mt-1" value={form.support_email}
              onChange={(event) => setForm({ ...form, support_email: event.target.value })} /></label>
            <label className="text-sm font-semibold">Support phone<input className="crm-input mt-1" value={form.support_phone}
              onChange={(event) => setForm({ ...form, support_phone: event.target.value })} /></label>
            <label className="text-sm font-semibold md:col-span-2">Description<textarea rows={3} maxLength={500} className="crm-input mt-1"
              value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active}
              onChange={(event) => setForm({ ...form, active: event.target.checked })} />Active</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.default_pinned}
              onChange={(event) => setForm({ ...form, default_pinned: event.target.checked })} />Pin for all users</label>
            <div className="md:col-span-2">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-bold text-cui-text">Producer codes</h3>
                <button type="button" className="text-sm font-semibold text-cui-primary" onClick={() => setForm({
                  ...form, producer_codes: [...form.producer_codes, { member_id: data?.members[0]?.user_id ?? '', state: '', line_of_business: '', code: '' }],
                })}>Add code</button>
              </div>
              <div className="space-y-2">
                {form.producer_codes.map((code, index) => <div key={`${index}-${code.member_id}`} className="grid gap-2 rounded-lg border border-cui-border p-3 sm:grid-cols-[2fr_70px_1fr_1fr_auto]">
                  <select aria-label="Producer" className="crm-input" value={code.member_id} onChange={(event) => {
                    const codes = [...form.producer_codes]; codes[index] = { ...codes[index], member_id: event.target.value }; setForm({ ...form, producer_codes: codes });
                  }}>{data?.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.name}</option>)}</select>
                  <input aria-label="State" maxLength={2} placeholder="AZ" className="crm-input uppercase" value={code.state} onChange={(event) => {
                    const codes = [...form.producer_codes]; codes[index] = { ...codes[index], state: event.target.value }; setForm({ ...form, producer_codes: codes });
                  }} />
                  <input aria-label="Line of business" placeholder="Line" className="crm-input" value={code.line_of_business} onChange={(event) => {
                    const codes = [...form.producer_codes]; codes[index] = { ...codes[index], line_of_business: event.target.value }; setForm({ ...form, producer_codes: codes });
                  }} />
                  <input required aria-label="Producer code" placeholder="Code" className="crm-input" value={code.code} onChange={(event) => {
                    const codes = [...form.producer_codes]; codes[index] = { ...codes[index], code: event.target.value }; setForm({ ...form, producer_codes: codes });
                  }} />
                  <button type="button" aria-label="Remove producer code" className="crm-button-danger px-3"
                    onClick={() => setForm({ ...form, producer_codes: form.producer_codes.filter((_, row) => row !== index) })}><Trash2 className="h-4 w-4" /></button>
                </div>)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button type="submit" className="crm-button-primary" disabled={busy || !form.name || !form.portal_url}>Save platform</button>
              {form.id && <button type="button" className="crm-button-danger" disabled={busy} onClick={() => void remove()}>Remove</button>}
            </div>
          </form>
          {form.id && <div className="mt-5 border-t border-cui-border pt-4">
            <h3 className="text-sm font-bold text-cui-text">Appointment files</h3>
            <ul className="mt-2 divide-y divide-cui-border">
              {selected?.documents.map((document) => <li key={document.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-cui-muted" /><span className="truncate">{document.file_name}</span></span>
                <span className="flex shrink-0 gap-2"><a className="crm-button" href={`/api/carrier-portals/documents/${document.id}`}>Download</a>
                  <button type="button" className="crm-button-danger" disabled={busy} onClick={() => void removeDocument(document.id)}>Remove</button></span>
              </li>)}
              {!selected?.documents.length && <li className="py-2 text-sm text-cui-muted">No files uploaded.</li>}
            </ul>
            <label className="mt-3 block text-sm font-semibold">Upload file
              <input ref={fileInput} type="file" disabled={busy} className="crm-input mt-1"
                accept=".pdf,.docx,.jpg,.jpeg,.png,.webp,.txt"
                onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
            </label>
          </div>}
        </CardBody>
      </Card>
    </div>
  </div>;
}
