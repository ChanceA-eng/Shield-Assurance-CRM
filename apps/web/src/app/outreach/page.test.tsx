import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import OutreachPage from './page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('keeps outreach sections visible without showing false zero or empty states', () => {
  const html = renderToStaticMarkup(<OutreachPage />);
  expect(html).toContain('Sequences in flight (--)');
  expect(html).toContain('Outbox — drafts awaiting your approval (--)');
  expect(html).toContain('Loading approval drafts');
  expect(html).not.toContain('Nothing waiting.');
  expect(html).not.toContain('No one is enrolled yet.');
  expect(html).not.toContain('No outreach attempts match this status.');
});
