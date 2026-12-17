'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { createSupabaseBrowserAuthClient } from '../../lib/supabase-auth-browser';
import { workspaceFetch } from '../../lib/workspace-fetch';

interface LoginFormProps {
  redirectTo: string;
}

export default function LoginForm({ redirectTo }: LoginFormProps): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [factorId, setFactorId] = useState('');
  const [code, setCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);

  const requireSecondStep = async (): Promise<boolean> => {
    const supabase = createSupabaseBrowserAuthClient();
    const level = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (level.data?.nextLevel !== 'aal2' || level.data.currentLevel === 'aal2') return false;
    const factors = await supabase.auth.mfa.listFactors();
    const factor = factors.data?.totp.find((item) => item.status === 'verified');
    if (!factor) return false;
    setFactorId(factor.id); setCode(''); setPassword('');
    return true;
  };

  useEffect(() => {
    void (async () => {
      const { data } = await createSupabaseBrowserAuthClient().auth.getSession();
      if (data.session) await requireSecondStep();
    })().catch(() => undefined);
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    if (submitting) {
      return;
    }

    setSubmitting(true);
    setErrorMessage('');

    try {
      if (factorId && useRecoveryCode) {
        await workspaceFetch<{ message: string }>('/api/auth/mfa-recovery', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
        });
        window.location.replace('/account?tab=security&mfa=required');
        return;
      }
      if (factorId) {
        const { error } = await createSupabaseBrowserAuthClient().auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
        if (error) {
          setErrorMessage('That code did not work. Check your authenticator app and try again.');
          return;
        }
        window.location.replace(redirectTo);
        return;
      }
      if (recovery) {
        const result = await workspaceFetch<{ message: string }>('/api/auth/recovery', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
        });
        setNotice(result.message);
        return;
      }
      const supabase = createSupabaseBrowserAuthClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      if (await requireSecondStep()) return;
      window.location.replace(redirectTo);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelSecondStep = async (): Promise<void> => {
    await createSupabaseBrowserAuthClient().auth.signOut();
    setFactorId(''); setCode(''); setErrorMessage('');
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#091424] px-6 py-16 text-white">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.18),_transparent_38%),linear-gradient(135deg,_rgba(17,24,39,0.94),_rgba(8,22,43,0.98))]" />
      <div className="absolute inset-x-0 top-0 h-56 bg-[linear-gradient(180deg,_rgba(14,165,233,0.2),_transparent)]" />

      <div className="relative w-full max-w-md rounded-[28px] border border-white/10 bg-white/8 p-8 shadow-[0_30px_90px_rgba(0,0,0,0.45)] backdrop-blur">
        <div className="mb-8 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-[0.32em] text-cyan-200/80">Shield Assurance</p>
          <h1 className="text-3xl font-semibold tracking-tight text-white">{factorId ? 'Two-step verification' : recovery ? 'Reset password' : 'Sign in'}</h1>
          <p className="text-sm leading-6 text-slate-300">
            {factorId ? 'Enter the 6-digit code from your authenticator app.' : recovery ? 'Enter your sign-in email to request a reset link.' : 'Sign in to your agency workspace.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {factorId ? <div className="space-y-2">
            <label htmlFor="code" className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-300">{useRecoveryCode ? 'Recovery code' : 'Authentication code'}</label>
            <input id="code" inputMode={useRecoveryCode ? 'text' : 'numeric'} autoComplete="one-time-code" {...(useRecoveryCode ? { maxLength: 11 } : { pattern: '[0-9]{6}', maxLength: 6 })} required autoFocus value={code}
              onChange={(event) => setCode(useRecoveryCode ? event.target.value : event.target.value.replace(/\D/g, ''))}
              className="w-full rounded-2xl border border-white/12 bg-slate-950/50 px-4 py-3 text-center text-lg tracking-[0.4em] text-white outline-none transition focus:border-cyan-300/70 focus:bg-slate-950/70"
              placeholder="000000" />
          </div> : <>
          <div className="space-y-2">
            <label htmlFor="email" className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-300">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              className="w-full rounded-2xl border border-white/12 bg-slate-950/50 px-4 py-3 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/70 focus:bg-slate-950/70"
              placeholder="you@shieldassurance.com"
            />
          </div>

          {!recovery ? <div className="space-y-2">
            <label htmlFor="password" className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-300">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                className="w-full rounded-2xl border border-white/12 bg-slate-950/50 py-3 pl-4 pr-12 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/70 focus:bg-slate-950/70"
                placeholder="Enter your password"
              />
              <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}
                onClick={() => setShowPassword((value) => !value)}
                className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-slate-300 hover:text-white">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                  {showPassword ? <path d="M3 3l18 18" /> : null}
                </svg>
              </button>
            </div>
          </div> : null}
          </>}

          {errorMessage ? (
            <div role="alert" className="rounded-2xl border border-red-400/20 bg-red-500/10 px-4 py-3 text-sm text-red-100">{errorMessage}</div>
          ) : null}
          {notice ? <p role="status" className="text-sm text-cyan-100">{notice}</p> : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-cyan-300 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-cyan-300/70"
          >
            {submitting ? factorId ? 'Verifying...' : recovery ? 'Requesting...' : 'Signing in...' : factorId ? 'Verify' : recovery ? 'Send reset link' : 'Sign in'}
          </button>
          {factorId ? <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" className="text-sm text-cyan-200 underline" onClick={() => { setUseRecoveryCode((value) => !value); setCode(''); setErrorMessage(''); }}>{useRecoveryCode ? 'Use authenticator code' : 'Lost your authenticator? Use a recovery code'}</button>
            <button type="button" className="text-sm text-cyan-200 underline" onClick={() => void cancelSecondStep()}>Use a different account</button>
          </div>
            : <button type="button" className="text-sm text-cyan-200 underline" onClick={() => {
              setRecovery((value) => !value); setErrorMessage(''); setNotice(''); setPassword('');
            }}>{recovery ? 'Back to sign in' : 'Forgot password?'}</button>}
        </form>
      </div>
    </div>
  );
}
