import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import EndorsementsPage from './page';

vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('keeps the endorsement action and table headings visible while records load', () => {
  const html = renderToStaticMarkup(<EndorsementsPage />);
  expect(html).toContain('+ New Endorsement');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('>Insured</th>');
  expect(html).not.toContain('No open endorsements found.');
});
