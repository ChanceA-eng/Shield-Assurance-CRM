import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import TaskTimelinessChart from './TaskTimelinessChart';

describe('TaskTimelinessChart', () => {
  it('keeps missing timing data out of the chart and exposes a compact data-quality note', () => {
    const html = renderToStaticMarkup(<TaskTimelinessChart metrics={{
      on_time: 0, overdue: 0, open: 0, completed: 11, unclassified: 11,
    }} />);

    expect(html).toContain('No tasks with complete timing data to display.');
    expect(html).toContain('Data quality: 11 tasks need timing data');
    expect(html).toContain('excluded from this breakdown');
    expect(html).not.toContain('Timing unavailable');
  });

  it('charts only classified timing while retaining the excluded task count', () => {
    const html = renderToStaticMarkup(<TaskTimelinessChart metrics={{
      on_time: 2, overdue: 1, open: 3, completed: 4, unclassified: 11,
    }} />);

    expect(html).toContain('Completed on time: 2');
    expect(html).toContain('Overdue / completed late: 1');
    expect(html).toContain('Open / not overdue: 3');
    expect(html).toContain('Data quality: 11 tasks need timing data');
    expect(html).not.toContain('Timing unavailable');
  });
});
