'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import type { Route } from 'next';

/**
 * Standard page content wrapper: CoreUI-style page header plus content area.
 * The global sidebar and header are provided by AppShell in the root layout.
 */
export default function SectionLayout({ title, children, fill = false }: { title: string; children: React.ReactNode; fill?: boolean }): JSX.Element {
  const pathname = usePathname();

  const pathParts = pathname.split('/').filter(Boolean);
  const moduleIndex = pathParts.indexOf('module');
  const moduleId = moduleIndex >= 0 ? pathParts[moduleIndex + 1] : null;
  const onModuleRoute = pathname.startsWith('/learning/module/') && Boolean(moduleId);
  const onModuleOverview = onModuleRoute && pathname === `/learning/module/${moduleId}`;
  const exitHref = onModuleOverview
    ? '/learning/course/contractor-insurance-fundamentals/overview'
    : `/learning/module/${moduleId}`;

  return (
    <div className={`flex min-h-full min-w-0 flex-col ${fill ? 'h-full' : ''}`} data-crm-page>
      {!onModuleRoute ? <h1 className="sr-only">{title}</h1> : null}
      {onModuleRoute ? (
        <div className="flex justify-end px-4 pt-4 md:px-6">
          <Link
            href={exitHref as Route}
            className="crm-button-danger"
          >
            Exit
          </Link>
        </div>
      ) : null}
      <div className={`flex-1 p-4 md:p-6 ${fill ? 'flex min-h-0 flex-col' : ''}`}>{children}</div>
    </div>
  );
}
