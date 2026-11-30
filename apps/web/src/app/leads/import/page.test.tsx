import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import ImportCenterPage from './page';

vi.mock('next/navigation', () => ({ usePathname: () => '/leads/import' }));

afterEach(() => vi.unstubAllGlobals());

it('does not present an empty import history before it has loaded', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<ImportCenterPage />);
  expect(html).toContain('Loading import history...');
  expect(html).not.toContain('No imports yet.');
});
