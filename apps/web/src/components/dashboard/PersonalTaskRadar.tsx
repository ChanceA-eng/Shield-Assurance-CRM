'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { radarBucketLabels, radarBuckets, radarCategories, radarCategoryLabels, type RadarBucket } from '../../lib/dashboard-radar';
import type { RadarTaskSummary } from '../../lib/dashboard-radar-tasks';
import { workspaceFetch } from '../../lib/workspace-fetch';

export default function PersonalTaskRadar({ agent }: { agent: string }): JSX.Element {
  const [bucket, setBucket] = useState<RadarBucket>('overdue');
  const [summary, setSummary] = useState<RadarTaskSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setSummary(null);
    void workspaceFetch<{ tasks: RadarTaskSummary | null }>(`/api/dashboard?section=radar-tasks&agent=${encodeURIComponent(agent)}`)
      .then((result) => { if (active) setSummary(result.tasks); })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Tasks could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [agent, revision]);

  const progress = summary?.progress;
  const percent = progress && progress.totalToday > 0 ? Math.round(progress.completedToday * 100 / progress.totalToday) : 0;
  const rate = progress && progress.timedThisWeek > 0 ? Math.round(progress.onTimeThisWeek * 100 / progress.timedThisWeek) : null;
  return <Card>
    <CardHeader>My Focus Today</CardHeader>
    <CardBody>
      {loading ? <p role="status" className="text-sm text-cui-muted">Loading tasks…</p>
        : error ? <p role="alert" className="text-sm text-cui-danger">{error}{' '}
          <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button></p>
        : !summary || !progress ? <p className="text-sm text-cui-muted">Task access unavailable.</p>
        : <>
          <p className="mb-3 text-xs text-cui-muted">Includes open, unassigned tasks on assigned leads. Assign a task to track its completion here.</p>
          <div className="mb-4 flex items-center gap-3">
            <svg viewBox="0 0 36 36" className="h-11 w-11 shrink-0" role="img" aria-label={`${progress.completedToday} of ${progress.totalToday} tasks completed today`}>
              <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="4" className="text-cui-light" />
              <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="4" className="text-cui-primary"
                strokeDasharray={`${percent * 0.94248} 94.248`} transform="rotate(-90 18 18)" />
            </svg>
            <div className="text-sm">
              <p className="font-semibold">{progress.completedToday} of {progress.totalToday} tasks completed today</p>
              <p className="text-xs text-cui-muted">On-time this week: {rate === null ? '—' : `${rate}%`}</p>
            </div>
          </div>
          <div className="crm-tabs mb-3 flex flex-wrap" aria-label="Task timing">
            {radarBuckets.map((item) => {
              const count = Object.values(summary.counts[item]).reduce((total, value) => total + value, 0);
              return <button key={item} type="button" className="crm-tab" aria-pressed={bucket === item}
                onClick={() => setBucket(item)}>{radarBucketLabels[item]} ({count})</button>;
            })}
          </div>
          <div className="divide-y divide-cui-border">
            {radarCategories.map((category) => {
              const params = new URLSearchParams({ radarAgent: agent, radarBucket: bucket, radarCategory: category });
              return <Link key={category} href={`/tasks?${params.toString()}`}
                className={`flex items-center justify-between border-l-2 py-2 pl-3 text-sm hover:bg-cui-light ${bucket === 'overdue' ? 'border-cui-danger/60' : 'border-transparent'}`}>
                <span>{radarCategoryLabels[category]}</span><span className="font-semibold">{summary.counts[bucket][category]} →</span>
              </Link>;
            })}
          </div>
          <Link href="/tasks" className="mt-4 inline-block text-xs font-semibold text-cui-primary-strong hover:underline">View tasks →</Link>
        </>}
    </CardBody>
  </Card>;
}
