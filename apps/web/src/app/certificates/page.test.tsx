import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import CertificatesPage from './page';

vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('keeps the certificate action and table headings visible while records load', () => {
  const html = renderToStaticMarkup(<CertificatesPage />);
  expect(html).toContain('+ Request Certificate');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('>Insured</th>');
  expect(html).not.toContain('No certificates found.');
});
