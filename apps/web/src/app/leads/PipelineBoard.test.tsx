import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import PipelineBoard from './PipelineBoard';

it('labels incomplete stage totals and identifies complete totals as shown leads only', () => {
  const html = renderToStaticMarkup(<PipelineBoard leads={[
    { id: 'one', full_name: 'One', status: 'new', estimated_premium: 9000, forecast_premium: 1000, created_at: '2026-01-01' },
    { id: 'two', full_name: 'Two', status: 'new', estimated_premium: 5000, forecast_premium: null,
      forecast_issue: 'missing_coverage', created_at: '2026-01-01' },
    { id: 'three', full_name: 'Three', status: 'quoted', forecast_premium: 2000, created_at: '2026-01-01' },
  ]} taskDueByLead={{}} unreadByLead={{}} onStatusChange={vi.fn()} onSelectLead={vi.fn()} />);
  expect(html).toContain('Shown: partial (1 missing)');
  expect(html).toContain('Shown: $2K');
  expect(html).toContain('Add coverage');
  expect(html).not.toContain('$9K');
  expect(html).not.toContain('$5K');
});
