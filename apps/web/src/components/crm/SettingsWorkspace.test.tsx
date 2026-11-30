import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import SettingsWorkspace from './SettingsWorkspace';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('tab=email') }));

it('preloads only the settings tabs the user is allowed to see', () => {
  vi.stubGlobal('React', React);
  try {
    const html = renderToStaticMarkup(<SettingsWorkspace team={null} emailRequests={null} restricted allowedTabs={['email']} />);
    expect(html).toContain('id="panel-email"');
    expect(html).toContain('role="tablist" aria-label="Settings sections" class="crm-tabs mb-5 flex-wrap"');
    expect(html).toContain('>From</dt>');
    expect(html).not.toContain('id="panel-team"');
    expect(html).not.toContain('id="panel-integrations"');
    expect(html).not.toContain('id="panel-automation"');
  } finally {
    vi.unstubAllGlobals();
  }
});
