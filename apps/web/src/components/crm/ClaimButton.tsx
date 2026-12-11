'use client';
import React, { useState } from 'react';
import { workspaceFetch } from '../../lib/workspace-fetch';

export default function ClaimButton({ type, id, name, onClaimed }: {
  type: 'lead' | 'client'; id: string; name: string; onClaimed: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const claim = (event: React.MouseEvent): void => {
    event.stopPropagation();
    setBusy(true); setError('');
    void workspaceFetch('/api/agency/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ record_type: type, record_id: id }) })
      .then(onClaimed)
      .catch((failure: unknown) => { setError(failure instanceof Error ? failure.message : 'This record could not be claimed.'); onClaimed(); })
      .finally(() => setBusy(false));
  };
  return <span>
    <button type="button" disabled={busy} aria-label={`Claim ${name}`} onClick={claim}
      className="rounded border border-cui-primary-strong px-2 py-0.5 text-xs font-semibold text-cui-primary-strong hover:bg-cui-light disabled:opacity-50">
      {busy ? 'Claiming...' : 'Claim'}
    </button>
    {error ? <span role="alert" className="mt-1 block text-xs text-cui-danger">{error}</span> : null}
  </span>;
}
