import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import CourseBuilderPage from './page';

vi.mock('../../../components/crm/SectionLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('keeps the course list structure visible while courses load', () => {
  const html = renderToStaticMarkup(<CourseBuilderPage />);
  expect(html).toContain('Create Course');
  expect(html).toContain('aria-label="Loading courses"');
  expect(html).not.toContain('Loading course studio...');
});
