import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ClaimsPage from './page';

vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('renders the claims filter and table before data arrives without an empty result', () => {
  const html = renderToStaticMarkup(<ClaimsPage />);
  expect(html).toContain('Claim status filter');
  expect(html).toContain('>Insured</th>');
  expect(html).toContain('aria-busy="true"');
  expect(html).not.toContain('No claims found for this filter.');
});
