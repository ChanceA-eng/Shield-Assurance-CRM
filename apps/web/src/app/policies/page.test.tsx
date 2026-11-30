import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import PoliciesPage from './page';

const state = vi.hoisted(() => ({ query: '', workspace: 'account' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.query) }));
vi.mock('../../context/StaffWorkspaceContext', () => ({ useStaffWorkspace: () => state.workspace }));
vi.mock('../../context/WorkspaceNavigationContext', () => ({
  useWorkspaceNavigation: () => ({ back: vi.fn() }),
  useUnsavedChanges: () => ({ confirmDiscard: vi.fn(), markSaved: vi.fn() }),
}));
vi.mock('../../components/crm/StaffRecordList', () => ({ default: () => <div>Scoped policy list</div> }));
vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

beforeEach(() => { state.query = ''; state.workspace = 'account'; });

it('keeps the restricted policy list for ordinary navigation', () => {
  expect(renderToStaticMarkup(<PoliciesPage />)).toContain('Scoped policy list');
});

it.each(['account_id', 'lead_id', 'quote_id', 'renew_from_id', 'rewrite_from_id'])(
  'explains that restricted policy handoffs are unavailable for %s', (key) => {
    state.query = `${key}=example`;
    const html = renderToStaticMarkup(<PoliciesPage />);
    expect(html).toContain('not available in your current workspace');
    expect(html).toContain('Ask an authorized colleague');
    expect(html).not.toContain('Scoped policy list');
  },
);

it('keeps the full workspace policy handoff available', () => {
  state.workspace = 'full';
  state.query = 'account_id=example&quote_id=example';
  const html = renderToStaticMarkup(<PoliciesPage />);
  expect(html).toContain('Back');
  expect(html).not.toContain('not available in your current workspace');
  expect(html).not.toContain('Scoped policy list');
});
