'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { INTEGRATION_NAMES } from '../../lib/integration-catalog';
import { Card, CardBody, CardHeader } from '../ui/Card';

type IntegrationState = 'missing' | 'configured' | 'healthy' | 'failed';
interface Integration {
  id: string;
  name: string;
  state: IntegrationState;
  detail: string;
  connections?: Array<{
    email: string;
    status: string;
    last_sync_at: string | null;
    watch_expires_at: string | null;
    bootstrap_complete: boolean;
  }>;
}
interface IntegrationResponse { integrations: Integration[] }

const stateLabels: Record<IntegrationState, string> = {
  missing: 'Unavailable',
  configured: 'Not yet verified',
  healthy: 'Connected',
  failed: 'Needs attention',
};
const stateStyles: Record<IntegrationState, string> = {
  missing: 'bg-slate-100 text-slate-700',
  configured: 'bg-amber-100 text-amber-900',
  healthy: 'bg-green-100 text-green-900',
  failed: 'bg-rose-100 text-rose-900',
};

function formatSyncDate(value: string | null): string {
  if (!value) return 'Not synced';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Last sync unavailable' : `Last sync ${parsed.toLocaleString()}`;
}

export default function IntegrationStatusWorkspace(): JSX.Element {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [loading, setLoading] = useState({ email: true, other: true });
  const [errors, setErrors] = useState({ email: '', other: '' });
  const version = useRef(0);

  const load = useCallback(async () => {
    const request = ++version.current;
    setLoading({ email: true, other: true });
    setErrors({ email: '', other: '' });
    await Promise.all((['email', 'other'] as const).map(async (section) => {
      try {
        const result = await workspaceFetch<IntegrationResponse>(`/api/settings/integrations?section=${section}`);
        const entries = result.integrations.filter((item) => section === 'email' ? item.id === 'resend' : item.id !== 'resend');
        const expected = section === 'email' ? ['resend'] : ['database', 'gmail', 'openai'];
        if (expected.some((id) => !entries.some((item) => item.id === id))) throw new Error('Integration status response was incomplete. Retry the status check.');
        if (version.current === request) setIntegrations((current) => [
          ...current.filter((item) => section === 'email' ? item.id !== 'resend' : item.id === 'resend'),
          ...entries,
        ]);
      } catch (failure) {
        if (version.current === request) setErrors((current) => ({ ...current, [section]: failure instanceof Error ? failure.message : 'Integration status could not be loaded.' }));
      } finally {
        if (version.current === request) setLoading((current) => ({ ...current, [section]: false }));
      }
    }));
  }, []);

  useEffect(() => { void load(); return () => { version.current++; }; }, [load]);

  const checking = loading.email || loading.other;

  return (
    <Card>
      <CardHeader actions={<button type="button" disabled={checking} onClick={() => void load()} className="text-sm font-semibold text-cui-primary disabled:opacity-50">
        Refresh status
      </button>}>Integrations</CardHeader>
      <CardBody className="space-y-4">
        {(['other', 'email'] as const).map((section) => errors[section] ? <div key={section} role="alert" className="rounded border border-cui-danger/30 bg-cui-danger/5 p-3 text-sm text-cui-danger">
          <p>{errors[section]}</p><button type="button" disabled={checking} onClick={() => void load()} className="mt-2 font-semibold underline">Retry status check</button>
        </div> : null)}
        <ul className="space-y-3" aria-label="Integration status">
        {Object.entries(INTEGRATION_NAMES).map(([id, name]) => {
          const section = id === 'resend' ? 'email' : 'other';
          const integration = integrations.find((item) => item.id === id);
          if (!integration) return <li key={id} className="rounded-xl border border-cui-border bg-white p-4" aria-busy={loading[section]}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-cui-text">{name}</h3>
              <span className="text-xs text-cui-muted">{loading[section] ? '—' : 'Status unavailable'}</span>
            </div>
          </li>;
          return (
            <li key={integration.id} className="rounded-xl border border-cui-border bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-cui-text">{integration.name}</h3>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${stateStyles[integration.state]}`}>
                  {loading[section] || errors[section] ? 'Last checked: ' : ''}{stateLabels[integration.state]}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
              {integration.id === 'gmail' ? <Link href="/account?tab=integrations" className="crm-button mt-3">Manage Gmail</Link> : null}
              {integration.id === 'resend' ? <a href="/settings?tab=email" className="crm-button mt-3">Manage email</a> : null}
              {integration.id === 'openai' && integration.state !== 'missing' ? <Link href="/communication" className="crm-button mt-3">Open conversations</Link> : null}
              </div>
              {integration.id === 'gmail' && integration.state === 'missing' ? <>
                <p className="mt-2 text-sm text-cui-muted">Agent Gmail is not enabled for CRM workflows. Accounts listed below are individual Google connections.</p>
                <details className="mt-2 text-sm text-cui-muted">
                  <summary className="cursor-pointer font-semibold">Administrator setup</summary>
                  <p className="mt-2">{integration.detail}</p>
                </details>
              </> : <p className="mt-2 text-sm text-cui-muted">{integration.detail}</p>}
              {integration.connections?.length ? <ul className="mt-3 divide-y divide-cui-border rounded border border-cui-border">
                {integration.connections.map((connection) => (
                  <li key={connection.email} className="flex flex-wrap justify-between gap-2 p-3 text-xs">
                    <span className="break-all font-semibold text-cui-text">{connection.email}</span>
                    <span className="text-cui-muted">
                      {connection.status === 'connected' && integration.state === 'missing'
                        ? 'Connected individually'
                        : connection.status === 'connected' && connection.bootstrap_complete
                          ? formatSyncDate(connection.last_sync_at)
                          : connection.status === 'reconnect' ? 'Reconnect required' : connection.status}
                    </span>
                  </li>
                ))}
              </ul> : null}
            </li>
          );
        })}
        </ul>
      </CardBody>
    </Card>
  );
}
