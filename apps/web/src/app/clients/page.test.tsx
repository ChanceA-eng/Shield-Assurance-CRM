import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ClientsPage from './page';

vi.mock('../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('../../context/StaffWorkspaceContext', () => ({ useStaffWorkspace: () => 'full' }));
vi.mock('../../context/NotificationContext', () => ({ useNotifications: () => ({ unreadMessages: { byClient: {} } }) }));
vi.mock('../../context/WorkspaceNavigationContext', () => ({
  useUnsavedChanges: () => ({ confirmDiscard: () => true, markSaved: () => {} }),
}));

it('renders the accounts table headings before data arrives without an empty result', () => {
  const html = renderToStaticMarkup(<ClientsPage />);
  expect(html).toContain('>Account / Contact</th>');
  expect(html).toContain('aria-busy="true"');
  expect(html).not.toContain('No accounts found.');
});
