import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import LearningCenterPage from './page';

vi.mock('../../context/WorkspaceNavigationContext', () => ({
  useWorkspaceNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock('../../context/StaffWorkspaceContext', () => ({
  useStaffWorkspace: () => 'full',
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/learning' }));

afterEach(() => vi.unstubAllGlobals());

it('keeps the course layout stable while data loads without suggesting installation', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<LearningCenterPage />);
  expect(html).toContain('aria-label="Loading courses and progress"');
  expect(html).not.toContain('Loading learning dashboard...');
  expect(html).not.toContain('Checking course availability...');
  expect(html).not.toContain('>Start Course</button>');
});
