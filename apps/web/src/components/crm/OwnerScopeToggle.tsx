'use client';
import React from 'react';
import type { OwnerScope } from '../../lib/record-owners';

const options: ReadonlyArray<readonly [OwnerScope, string]> = [['mine', 'My book'], ['unassigned', 'Unassigned'], ['all', 'All agency']];

export default function OwnerScopeToggle({ value, onChange, className = 'mt-3' }: {
  value: OwnerScope; onChange: (value: OwnerScope) => void; className?: string;
}): JSX.Element {
  return <div className={`flex flex-wrap items-center gap-2 ${className}`} role="group" aria-label="Record owner">
    {options.map(([scope, label]) => <button key={scope} type="button" aria-pressed={value === scope}
      onClick={() => onChange(scope)} className="crm-tab">{label}</button>)}
  </div>;
}
