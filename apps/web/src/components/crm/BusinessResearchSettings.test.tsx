import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import BusinessResearchSettings from './BusinessResearchSettings';

it('shows research setting labels without presenting unknown values as saved settings', () => {
  vi.stubGlobal('React', React);
  try {
    const html = renderToStaticMarkup(<BusinessResearchSettings />);
    expect(html).toContain('Enable Lead Finder and automatic research');
    expect(html).toContain('DOL Form 5500 employer filings');
    expect(html).toContain('Tasks per agent / day');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('type="checkbox"');
  } finally {
    vi.unstubAllGlobals();
  }
});
