'use client';

import React from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { TaskTimeliness } from '../../lib/task-timeliness';

export default function TaskTimelinessChart({ metrics }: { metrics: TaskTimeliness }): JSX.Element {
  const timedTaskCount = metrics.on_time + metrics.overdue + metrics.open;
  const taskCount = `${metrics.unclassified} task${metrics.unclassified === 1 ? '' : 's'}`;
  const rows = [{ name: 'Completed on time', value: metrics.on_time, color: '#4dbd74' },
    { name: 'Overdue / completed late', value: metrics.overdue, color: '#f86c6b' },
    { name: 'Open / not overdue', value: metrics.open, color: '#73818f' }];
  return <div>
    <p className="text-center text-sm font-semibold">Completed: {metrics.completed}</p>
    <div className="h-52" role="img" aria-label={`Task timing: ${metrics.on_time} completed on time, ${metrics.overdue} overdue or completed late, ${metrics.open} open and not overdue; ${taskCount} excluded because timing data is missing or invalid`}>
      {timedTaskCount > 0 ? (
        <ResponsiveContainer width="100%" height="100%">
          <PieChart><Pie data={rows} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" animationDuration={1500}>
            {rows.map((row) => <Cell key={row.name} fill={row.color} />)}
          </Pie><Tooltip /></PieChart>
        </ResponsiveContainer>
      ) : <div className="flex h-full items-center justify-center text-center text-sm text-cui-muted">No tasks with complete timing data to display.</div>}
    </div>
    {metrics.unclassified > 0 ? <details className="mx-auto max-w-lg text-center text-xs text-cui-muted">
      <summary className="cursor-pointer font-semibold">Data quality: {taskCount} {metrics.unclassified === 1 ? 'needs' : 'need'} timing data</summary>
      <p className="pt-1">Tasks without a valid deadline or recorded completion time are excluded from this breakdown.</p>
    </details> : null}
    {timedTaskCount > 0 ? <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
      {rows.map((row) => <span key={row.name} className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: row.color }} />{row.name}: {row.value}
      </span>)}
    </div> : null}
  </div>;
}
