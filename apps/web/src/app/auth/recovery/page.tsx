'use client';
import { useEffect, useState } from 'react';
import { workspaceFetch } from '../../../lib/workspace-fetch';

export default function RecoverPassword(): JSX.Element {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#091424] px-6 py-16 text-white">
    <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.18),_transparent_38%),linear-gradient(135deg,_rgba(17,24,39,0.94),_rgba(8,22,43,0.98))]" />
    <div aria-hidden="true" className="absolute inset-x-0 top-0 h-56 bg-[linear-gradient(180deg,_rgba(14,165,233,0.2),_transparent)]" />
    <section className="relative w-full max-w-md space-y-5 rounded-[28px] border border-white/10 bg-white/8 p-8 shadow-[0_30px_90px_rgba(0,0,0,0.45)] backdrop-blur">
    <div className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-[0.32em] text-cyan-200/80">Shield Assurance</p>
      <h1 className="text-3xl font-semibold tracking-tight text-white">Reset password</h1>
      <p className="text-sm leading-6 text-slate-300">Choose a new password for your account.</p>
    </div>
    {error ? <p role="alert" className="rounded-2xl border border-red-400/20 bg-red-500/10 px-4 py-3 text-sm text-red-100">{error}</p> : null}
    {done ? <><p role="status" className="text-sm text-cyan-100">Password changed.</p><a href="/account?tab=security" className="text-sm text-cyan-200 underline">Open My Account</a></> : <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError('');
      void workspaceFetch('/api/account/password', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, confirm_password: confirm }) })
        .then(() => { setPassword(''); setConfirm(''); setDone(true); })
        .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Password could not be reset.'))
        .finally(() => setBusy(false));
    }}>
      <label className="block text-sm font-semibold text-slate-200">New password<input disabled={!ready} required minLength={12} maxLength={72} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/12 bg-slate-950/50 px-4 py-3 text-sm text-white outline-none focus:border-cyan-300/70 disabled:opacity-60" /></label>
      <label className="block text-sm font-semibold text-slate-200">Confirm new password<input disabled={!ready} required minLength={12} maxLength={72} type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} className="mt-1 w-full rounded-2xl border border-white/12 bg-slate-950/50 px-4 py-3 text-sm text-white outline-none focus:border-cyan-300/70 disabled:opacity-60" /></label>
      <button disabled={busy || !ready} className="w-full rounded-2xl bg-cyan-300 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-60">{busy ? 'Saving...' : 'Save new password'}</button>
    </form>}
  </section></main>;
}
