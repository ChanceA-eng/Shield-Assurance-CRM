import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ClientWorkspacePage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ clientId: 'client-1' }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('../../../context/NotificationContext', () => ({
  useNotifications: () => ({ refresh: vi.fn(), unreadMessages: { byClient: {} } }),
}));
vi.mock('../../../context/WorkspaceNavigationContext', () => ({
  useWorkspaceNavigation: () => ({ navigate: vi.fn() }),
  useUnsavedChanges: vi.fn(),
}));
vi.mock('../../../hooks/useEmailDocument', () => ({
  useEmailDocument: () => ({ bodyDocument: null, setBodyDocument: vi.fn() }),
}));
vi.mock('../../../hooks/useAgencyTimeZone', () => ({
  useAgencyTimeZone: () => ({ timeZone: 'America/Phoenix' }),
}));

it('keeps the account detail layout visible while live data is loading', () => {
  const html = renderToStaticMarkup(<ClientWorkspacePage />);
  expect(html).toContain('aria-label="Loading account details"');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('Loading account...');
  expect(html).not.toContain('No placed coverage recorded.');
});
