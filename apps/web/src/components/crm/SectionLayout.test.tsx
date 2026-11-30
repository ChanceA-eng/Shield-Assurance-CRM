import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import SectionLayout from './SectionLayout';

const pathname = vi.hoisted(() => ({ value: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.value }));

afterEach(() => {
  pathname.value = '/';
  vi.unstubAllGlobals();
});

it('retains the page name for assistive technology without a visible title strip', () => {
  vi.stubGlobal('React', React);
  const html = renderToStaticMarkup(<SectionLayout title="Dashboard"><p>Content</p></SectionLayout>);
  expect(html).toContain('<h1 class="sr-only">Dashboard</h1>');
  expect(html).not.toContain('min-h-16');
  expect(html).not.toContain('<main');
});

it('retains the learning module exit action', () => {
  vi.stubGlobal('React', React);
  pathname.value = '/learning/module/5/lesson/1';
  const html = renderToStaticMarkup(<SectionLayout title="Lesson"><h1>Actual lesson title</h1></SectionLayout>);
  expect(html).toContain('href="/learning/module/5"');
  expect(html).toContain('>Exit</a>');
  expect(html).toContain('<h1>Actual lesson title</h1>');
  expect(html.match(/<h1/g)).toHaveLength(1);
});
