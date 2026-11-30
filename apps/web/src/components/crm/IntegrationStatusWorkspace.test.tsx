import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import IntegrationStatusWorkspace from './IntegrationStatusWorkspace';

afterEach(() => vi.unstubAllGlobals());

it('shows integration structure while live status is being checked', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<IntegrationStatusWorkspace />);
  expect(html).toContain('CRM database');
  expect(html).toContain('Agent Gmail');
  expect(html).toContain('Email delivery (Resend)');
  expect(html).toContain('AI assistance (OpenAI)');
  expect(html).toContain('aria-busy="true"');
  expect(html).not.toContain('>Connected</span>');
});
