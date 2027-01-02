'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, Printer, Trash2 } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { workspaceFetch } from '../../lib/workspace-fetch';

export interface ClientMaterial {
  id: string; title: string; category: string; description: string | null; file_name: string;
  content_type: string; file_size: number; created_at: string | null; url: string; builtin: boolean;
}
interface LibraryResponse { manager: boolean; materials: ClientMaterial[] }
const categoryLabels: Record<string, string> = {
  welcome: 'Welcome packet', claims: 'Claims', billing: 'Billing', safety: 'Safety', general: 'General',
};

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export async function openMaterial(material: ClientMaterial, download: boolean): Promise<void> {
  const url = material.builtin ? material.url : `${material.url}${download ? '' : '?disposition=inline'}`;
  if (!download) {
    const opened = window.open(url, '_blank');
    if (!opened) throw new Error('Allow pop-ups to preview and print this packet.');
    opened.opener = null;
    return;
  }
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(payload.message ?? 'Download failed.');
  }
  const blobUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = blobUrl; anchor.download = material.file_name;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
}

export default function ClientMaterialsLibrary({
  showBack = true,
  manage = false,
  onManagerChange,
  onDirtyChange,
}: {
  showBack?: boolean;
  manage?: boolean;
  onManagerChange?: (manager: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}): JSX.Element {
  const [materials, setMaterials] = useState<ClientMaterial[]>([]);
  const [manager, setManager] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('welcome');
  const [description, setDescription] = useState('');
  const load = useCallback(async (): Promise<void> => {
    setLoading(true); setError('');
    try {
      const response = await workspaceFetch<LibraryResponse>('/api/client-materials');
      setMaterials(response.materials); setManager(response.manager);
      onManagerChange?.(response.manager);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Welcome Packets could not be loaded.');
    } finally { setLoading(false); }
  }, [onManagerChange]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { onDirtyChange?.(manage && Boolean(file || title || description || category !== 'welcome')); }, [category, description, file, manage, onDirtyChange, title]);

  const upload = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!file || !title.trim()) { setError('Choose a file and enter a title.'); return; }
    setSaving(true); setError('');
    try {
      const form = new FormData();
      form.set('file', file); form.set('title', title.trim()); form.set('category', category); form.set('description', description.trim());
      const response = await fetch('/api/client-materials', { method: 'POST', body: form });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(payload.message ?? 'Packet upload failed.');
      }
      setFile(null); setTitle(''); setDescription(''); setCategory('welcome'); await load();
      onDirtyChange?.(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Packet upload failed.');
    } finally { setSaving(false); }
  };
  const remove = async (material: ClientMaterial): Promise<void> => {
    if (!window.confirm(`Remove "${material.title}" from Welcome Packets?`)) return;
    setSaving(true); setError('');
    try {
      await workspaceFetch(`/api/client-materials/${material.id}`, { method: 'DELETE' });
      setMaterials((current) => current.filter((item) => item.id !== material.id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Packet removal failed.');
    } finally { setSaving(false); }
  };

  return <div className="space-y-4">
    {error ? <p role="alert" className="rounded border border-cui-danger/30 bg-cui-danger/5 p-3 text-sm text-cui-danger">
      {error} <button type="button" className="font-semibold underline" onClick={() => void load()}>Retry</button>
    </p> : null}
    {loading ? <p role="status" className="text-sm text-cui-muted">Loading Welcome Packets...</p> : <div className="grid gap-3 md:grid-cols-2">
      {materials.map((material) => <article key={material.id} className="rounded-lg border border-cui-border bg-white p-3">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-cui-primary/10 p-2 text-cui-primary-strong"><FileText className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-sm font-semibold text-cui-text">{material.title}</h3>
            <p className="text-xs text-cui-muted">{categoryLabels[material.category] ?? 'Welcome packet'}{material.file_size ? ` · ${formatBytes(material.file_size)}` : ''}</p>
            {material.description ? <p className="mt-2 text-xs text-cui-muted">{material.description}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
              <button type="button" disabled={saving} onClick={() => void openMaterial(material, false).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Packet preview failed.'))}
                className="crm-button min-h-8 px-2 py-1"><Printer className="h-3.5 w-3.5" aria-hidden="true" /> Preview / print</button>
              <button type="button" disabled={saving} onClick={() => void openMaterial(material, true).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Packet download failed.'))}
                className="crm-button min-h-8 px-2 py-1"><Download className="h-3.5 w-3.5" aria-hidden="true" /> Download</button>
              {manage && manager && !material.builtin ? <button type="button" disabled={saving} onClick={() => void remove(material)}
                className="ml-auto inline-flex items-center gap-1 text-cui-danger"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove</button> : null}
            </div>
          </div>
        </div>
      </article>)}
    </div>}
    {!loading && !materials.length ? <p className="text-sm text-cui-muted">No Welcome Packets have been added.</p> : null}
    {manage && manager ? <Card>
      <CardHeader>Add Welcome Packet</CardHeader>
      <CardBody><form onSubmit={(event) => void upload(event)} className="grid gap-3 md:grid-cols-2">
        <label className="text-xs font-semibold text-cui-muted">Title
          <input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} className="crm-input mt-1" placeholder="New client checklist" />
        </label>
        <label className="text-xs font-semibold text-cui-muted">Category
          <select value={category} onChange={(event) => setCategory(event.target.value)} className="crm-input mt-1">
            {Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-cui-muted md:col-span-2">Short description
          <input maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} className="crm-input mt-1" />
        </label>
        <label className="text-xs font-semibold text-cui-muted md:col-span-2">Welcome Packet file
          <input required type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.txt" disabled={saving}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm" />
        </label>
        <div className="md:col-span-2"><button type="submit" disabled={saving} className="crm-button-primary">
          {saving ? 'Uploading...' : 'Add Welcome Packet'}
        </button></div>
      </form></CardBody>
    </Card> : null}
    {showBack ? <a href="/" className="inline-flex items-center gap-1 text-sm font-semibold text-cui-primary">Back to dashboard <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a> : null}
  </div>;
}
