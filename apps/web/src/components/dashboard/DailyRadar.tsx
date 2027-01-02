'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { formatArizonaDateTime } from '../../lib/arizona-time';
import type { UnreadRadar } from '../../lib/dashboard-unread-radar';
import PersonalTaskRadar from './PersonalTaskRadar';
import TodayAppointments from './TodayAppointments';

interface MemberDirectory { isAdmin: boolean; members: Array<{ id: string; name: string }> }

function messageTime(value: string, now: number): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return 'Invalid date';
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days}d ago` : formatArizonaDateTime(value);
}

function ReplyRadar({ agent, onReady }: { agent: string; onReady: () => void }): JSX.Element {
  const [data, setData] = useState<UnreadRadar | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadedAt, setLoadedAt] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null); setError(''); setLoading(true);
    void workspaceFetch<{ messages: UnreadRadar | null }>(`/api/dashboard?section=radar-messages&agent=${encodeURIComponent(agent)}`)
      .then((result) => { if (active) { setLoadedAt(Date.now()); setData(result.messages); } })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Messages could not be loaded.'); })
      .finally(() => { if (active) { setLoading(false); onReady(); } });
    return () => { active = false; };
  }, [agent, revision, onReady]);
  return <section aria-labelledby="attention-conversations" className="min-w-0">
      <h3 id="attention-conversations" className="mb-3 text-sm font-semibold text-cui-dark">Conversations</h3>
      {loading ? <p role="status" className="text-sm text-cui-muted">Loading messages…</p>
        : error ? <p role="alert" className="text-sm text-cui-danger">{error}{' '}
          <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button></p>
        : !data ? <p className="text-sm text-cui-muted">Message access unavailable.</p>
        : <>
          <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-lg bg-cui-light/60 px-3 py-2">
              <span className="block text-xs text-cui-muted">Unread</span>
              <strong className="text-cui-text">{data.unread}</strong>
            </div>
            <div className="rounded-lg bg-cui-light/60 px-3 py-2">
              <span className="block text-xs text-cui-muted">Waiting over 24 hours</span>
              <strong className="text-cui-text">{data.waiting.count}</strong>
            </div>
            {data.uncertain > 0 ? <p className="col-span-2 text-xs font-semibold text-amber-700">Verify {data.uncertain} reply status{data.uncertain === 1 ? '' : 'es'}</p> : null}
          </div>
          {data.previews.length ? <ul className="max-h-80 divide-y divide-cui-border overflow-y-auto">
            {data.previews.map((item) => <li key={item.key}>
              <Link href={{ pathname: '/communication', query: { conversation: item.key } }} className="block border-l-2 border-cui-primary/50 py-2 pl-3 hover:bg-cui-light">
                <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                  <span className="truncate">{item.name}</span>
                  {item.timestamp && <time dateTime={item.timestamp} title={formatArizonaDateTime(item.timestamp)} className="shrink-0 text-xs font-normal text-cui-muted">
                    {messageTime(item.timestamp, loadedAt)}
                  </time>}
                </span>
                <span className="block truncate text-xs text-cui-muted">{item.snippet || 'Message'}</span>
                <span className="text-xs text-cui-muted">
                  {[item.unread ? 'Unread' : null, item.replyStatus === 'waiting' ? 'Waiting 24h+' : item.replyStatus === 'uncertain' ? 'Verify reply' : null].filter(Boolean).join(' · ')}
                </span>
              </Link>
            </li>)}
          </ul> : <p className="py-3 text-sm text-cui-muted">No unread conversations.</p>}
          <Link href="/communication" className="mt-4 inline-block text-xs font-semibold text-cui-primary-strong hover:underline">Open communication</Link>
        </>}
  </section>;
}

export default function DailyRadar({ onReady }: { onReady: (part: 'members' | 'radar-tasks' | 'messages' | 'appointments') => void }): JSX.Element {
  const [agent, setAgent] = useState('self');
  const [directory, setDirectory] = useState<MemberDirectory | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const tasksReady = useCallback(() => onReady('radar-tasks'), [onReady]);
  const messagesReady = useCallback(() => onReady('messages'), [onReady]);
  const appointmentsReady = useCallback(() => onReady('appointments'), [onReady]);
  useEffect(() => {
    let active = true;
    setError('');
    void workspaceFetch<MemberDirectory>('/api/dashboard?section=radar-members')
      .then((result) => { if (active) setDirectory(result); })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Agent list could not be loaded.'); })
      .finally(() => { if (active) onReady('members'); });
    return () => { active = false; };
  }, [revision, onReady]);
  return <section aria-label="Personal workspace" className="space-y-3">
    {directory?.isAdmin && <div className="flex justify-end">
      <label className="flex items-center gap-2 text-xs font-semibold text-cui-muted">Viewing
        <select className="crm-input w-auto" aria-label="Viewing agent" value={agent} onChange={(event) => setAgent(event.target.value)}>
          <option value="self">My Queue</option>
          {directory.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select>
      </label>
    </div>}
    {error && <p role="alert" className="text-sm text-cui-danger">{error}{' '}
      <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button></p>}
    <div className="grid gap-4 md:grid-cols-2">
      <PersonalTaskRadar key={`tasks:${agent}`} agent={agent} onReady={tasksReady} />
      <Card>
        <CardHeader>Needs Your Attention</CardHeader>
        <CardBody className="grid gap-5 xl:grid-cols-2 xl:gap-0">
          <div className="min-w-0 xl:border-r xl:border-cui-border xl:pr-4">
            <ReplyRadar key={`messages:${agent}`} agent={agent} onReady={messagesReady} />
          </div>
          <div className="min-w-0 border-t border-cui-border pt-5 xl:border-t-0 xl:pl-4 xl:pt-0">
            <TodayAppointments agent={agent} onReady={appointmentsReady} />
          </div>
        </CardBody>
      </Card>
    </div>
  </section>;
}
