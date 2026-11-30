'use client';

import { useState } from 'react';
import { workspaceFetch } from '../../../lib/workspace-fetch';

export default function ConfirmAccount(): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  return <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#091424] px-6 py-16 text-white">
    <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.18),_transparent_38%),linear-gradient(135deg,_rgba(17,24,39,0.94),_rgba(8,22,43,0.98))]" />
    <div aria-hidden="true" className="absolute inset-x-0 top-0 h-56 bg-[linear-gradient(180deg,_rgba(14,165,233,0.2),_transparent)]" />
    <section className="relative w-full max-w-md space-y-5 rounded-[28px] border border-white/10 bg-white/8 p-8 shadow-[0_30px_90px_rgba(0,0,0,0.45)] backdrop-blur">
      <div className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-[0.32em] text-cyan-200/80">Shield Assurance</p>
        <h1 className="text-3xl font-semibold tracking-tight text-white">Confirm your account</h1>
      </div>
      {error ? <p role="alert" className="rounded-2xl border border-red-400/20 bg-red-500/10 px-4 py-3 text-sm text-red-100">{error}</p> : null}
      {message ? <p role="status" className="text-sm text-cyan-100">{message}</p> : <button disabled={busy}
        className="w-full rounded-2xl bg-cyan-300 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => {
          setBusy(true); setError('');
          const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search);
          void workspaceFetch<{ message: string; recovery?: boolean }>('/api/auth/confirm', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: params.get('type'), token_hash: params.get('token_hash') }),
          }).then((result) => {
            window.history.replaceState(null, '', '/auth/confirm');
            if (result.recovery) window.location.assign('/auth/recovery');
            else setMessage(result.message);
          }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'This link could not be verified.'))
            .finally(() => setBusy(false));
        }}>{busy ? 'Verifying...' : 'Confirm and continue'}</button>}
      <a href="/login" className="block text-sm text-cyan-200 underline">Back to sign in</a>
    </section>
  </main>;
}
