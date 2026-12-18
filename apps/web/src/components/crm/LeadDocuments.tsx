'use client';

import { useCallback, useEffect, useState } from 'react';
import { downloadAccountDocument, uploadLeadDocument, type LeadDocumentView } from '../../lib/account-document-client';
import { workspaceFetch, workspacePages } from '../../lib/workspace-fetch';
import FileDropZone from '../ui/FileDropZone';

export default function LeadDocuments({ leadId }: { leadId: string }): JSX.Element {
  const [documents, setDocuments] = useState<LeadDocumentView[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const endpoint = `/api/leads/${leadId}/documents`;
  const load = useCallback(async () => setDocuments(await workspacePages<LeadDocumentView>(endpoint, 100, 'page')), [endpoint]);
  useEffect(() => { void load().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Documents could not be loaded.')); }, [load]);
  return <section aria-label="Private lead documents" className="space-y-3 rounded border border-cui-border p-3">
    <h3 className="text-sm font-semibold">Private lead documents</h3>
    <FileDropZone label="Declarations page" disabled={busy} selectedNames={file ? [file.name] : []} resetAfterSelection
      onFiles={(files) => { setFile(files[0] ?? null); setError(''); }} />
    <button type="button" className="crm-button" disabled={busy || !file} onClick={() => {
      if (!file) return;
      setBusy(true); setError('');
      void uploadLeadDocument(leadId, file).then(async (result) => {
        if (!result.ok) throw new Error(result.message);
        setFile(null); await load();
      }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Upload failed.')).finally(() => setBusy(false));
    }}>{busy ? 'Working...' : 'Upload document'}</button>
    {documents.map((document) => <div key={document.id} className="flex items-center justify-between gap-2 text-sm">
      <button type="button" className="text-cui-primary underline" onClick={() => {
        void downloadAccountDocument(document).then((result) => { if (!result.ok) setError(result.message); });
      }}>{document.file_name}</button>
      <button type="button" disabled={busy} className="text-xs text-cui-danger" onClick={() => {
        if (!window.confirm(`Remove ${document.file_name}?`)) return;
        setBusy(true); setError('');
        void workspaceFetch(`${endpoint}?file_id=${document.id}`, { method: 'DELETE' }).then(load)
          .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Document could not be removed.')).finally(() => setBusy(false));
      }}>Remove</button>
    </div>)}
    {error ? <p role="alert" className="text-sm text-cui-danger">{error}
      <button type="button" className="ml-2 underline" onClick={() => { setError(''); void load().catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Documents could not be loaded.')); }}>Refresh documents</button>
    </p> : null}
  </section>;
}
