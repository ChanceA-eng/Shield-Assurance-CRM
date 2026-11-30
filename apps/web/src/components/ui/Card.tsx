import React from 'react';
import clsx from 'clsx';

export function Card({ className, children }: { className?: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className={clsx('min-w-0 rounded-2xl border border-cui-border bg-cui-panel shadow-card', className)}>{children}</div>
  );
}

export function CardHeader({
  className,
  children,
  actions,
}: {
  className?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}): JSX.Element {
  return (
    <div
      className={clsx(
        'flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-cui-border px-5 py-4',
        className,
      )}
    >
      <h2 className="text-base font-bold text-cui-dark">{children}</h2>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: React.ReactNode }): JSX.Element {
  return <div className={clsx('p-5', className)}>{children}</div>;
}
