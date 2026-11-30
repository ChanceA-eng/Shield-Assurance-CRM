import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import RenewalsPage from './page';

vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('keeps renewal windows and table headings visible before live data loads', () => {
  const html = renderToStaticMarkup(<RenewalsPage />);
  expect(html).toContain('30 Days');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('>Insured</th>');
  expect(html).not.toContain('No renewals found for this window.');
});
