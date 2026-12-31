'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, Settings2 } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { openMaterial, type ClientMaterial } from '../crm/ClientMaterialsLibrary';

interface ClientMaterialsResponse {
  manager: boolean;
  materials: ClientMaterial[];
}

export default function AgencyTools(): JSX.Element {
  const [data, setData] = useState<ClientMaterialsResponse | null>(null);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setError('');
    try {
      setData(await workspaceFetch<ClientMaterialsResponse>('/api/client-materials'));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Welcome packets could not be loaded.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const download = async (material: ClientMaterial): Promise<void> => {
    setOpening(material.id);
    setError('');
    try {
      await openMaterial(material, true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Tool download failed.');
    } finally {
      setOpening(null);
    }
  };

  return <Card>
    <CardHeader actions={data?.manager
      ? <a href="/client-materials" className="inline-flex items-center gap-1 text-xs font-semibold text-cui-primary">
        <Settings2 className="h-3.5 w-3.5" aria-hidden="true" /> Manage WP
      </a>
      : undefined}>Welcome Packets (WP)</CardHeader>
    <CardBody>
      {error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error}{' '}
        <button type="button" className="font-semibold underline" onClick={() => void load()}>Retry</button>
      </p> : null}
      {!data && !error ? <div role="status" className="h-20 animate-pulse rounded-lg bg-cui-light" aria-label="Loading welcome packets" /> : null}
      {data?.materials.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.materials.map((material) => <article key={material.id} className="flex min-w-0 items-center gap-3 rounded-lg border border-cui-border bg-white p-3">
          <span className="rounded-lg bg-cui-primary/10 p-2 text-cui-primary-strong">
            <FileText className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <button type="button" className="block max-w-full truncate text-left text-sm font-semibold text-cui-text hover:text-cui-primary"
              onClick={() => {
                setOpening(material.id); setError('');
                void openMaterial(material, false).catch((failure: unknown) => {
                  setError(failure instanceof Error ? failure.message : 'Tool preview failed.');
                }).finally(() => setOpening(null));
              }}>{material.title}</button>
            <p className="mt-0.5 truncate text-xs text-cui-muted">{material.description || material.file_name}</p>
          </div>
          <button type="button" disabled={opening === material.id} onClick={() => void download(material)}
            className="rounded-lg p-2 text-cui-primary hover:bg-cui-light disabled:opacity-50"
            aria-label={`Download ${material.title}`}>
            <Download className="h-4 w-4" aria-hidden="true" />
          </button>
        </article>)}
      </div> : data ? <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-cui-muted">No welcome packets available.</p>
        {data.manager ? <a href="/client-materials" className="crm-button-primary">Add WP</a> : null}
      </div> : null}
    </CardBody>
  </Card>;
}
