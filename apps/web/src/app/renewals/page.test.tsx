import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import RenewalsPage from './page';
import { WorkspaceNavigationProvider } from '../../context/WorkspaceNavigationContext';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

afterEach(() => vi.unstubAllGlobals());

it('keeps renewal windows and table headings visible before live data loads', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<WorkspaceNavigationProvider><RenewalsPage /></WorkspaceNavigationProvider>);
  expect(html).toContain('30 Days');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('>Insured</th>');
  expect(html).not.toContain('No renewals found for this window.');
});
