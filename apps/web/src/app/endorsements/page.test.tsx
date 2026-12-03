import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import EndorsementsPage from './page';
import { WorkspaceNavigationProvider } from '../../context/WorkspaceNavigationContext';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

afterEach(() => vi.unstubAllGlobals());

it('keeps the endorsement action and table headings visible while records load', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<WorkspaceNavigationProvider><EndorsementsPage /></WorkspaceNavigationProvider>);
  expect(html).toContain('+ New Endorsement');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('>Insured</th>');
  expect(html).not.toContain('No open endorsements found.');
});
