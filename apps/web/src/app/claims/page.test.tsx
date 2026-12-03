import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import ClaimsPage from './page';
import { WorkspaceNavigationProvider } from '../../context/WorkspaceNavigationContext';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

afterEach(() => vi.unstubAllGlobals());

it('renders the claims filter and table before data arrives without an empty result', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<WorkspaceNavigationProvider><ClaimsPage /></WorkspaceNavigationProvider>);
  expect(html).toContain('Claim status filter');
  expect(html).toContain('>Insured</th>');
  expect(html).toContain('aria-busy="true"');
  expect(html).not.toContain('No claims found for this filter.');
});
