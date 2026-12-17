'use client';
import { useCallback, useEffect, useState } from 'react';
import { createSupabaseBrowserAuthClient } from '../../lib/supabase-auth-browser';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { Card, CardBody, CardHeader } from '../ui/Card';

interface Enrollment { factorId: string; qr: string; secret: string }
const input = 'crm-input mt-1';

export default function MfaSettings({ required = false }: { required?: boolean }): JSX.Element {
  const [factorId, setFactorId] = useState<string | null | undefined>(undefined);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');

  const load = useCallback(async (): Promise<void> => {
    const result = await createSupabaseBrowserAuthClient().auth.mfa.listFactors();
    if (result.error) throw result.error;
    const id = result.data.totp.find((factor) => factor.status === 'verified')?.id ?? null;
    setFactorId(id);
    if (id) setRemaining((await workspaceFetch<{ remaining: number }>('/api/account/mfa-recovery')).remaining);
  }, []);
  useEffect(() => {
    void load().catch(() => { setFactorId(null); setError('Two-step verification status could not load. Reload and retry.'); });
  }, [load]);

  const run = async (task: () => Promise<void>): Promise<void> => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Two-step verification could not be updated.'); }
    finally { setBusy(false); }
  };

  const start = (): Promise<void> => run(async () => {
    const auth = createSupabaseBrowserAuthClient().auth.mfa;
    const existing = await auth.listFactors();
    for (const stale of existing.data?.all.filter((factor) => factor.status === 'unverified') ?? []) await auth.unenroll({ factorId: stale.id });
    const result = await auth.enroll({ factorType: 'totp', friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}` });
    if (result.error) throw result.error;
    setEnrollment({ factorId: result.data.id, qr: result.data.totp.qr_code, secret: result.data.totp.secret });
    setCode('');
  });

  const confirm = (): Promise<void> => run(async () => {
    if (!enrollment) return;
    const result = await createSupabaseBrowserAuthClient().auth.mfa.challengeAndVerify({ factorId: enrollment.factorId, code: code.trim() });
    if (result.error) throw new Error('That code did not work. Check your authenticator app and try again.');
    setEnrollment(null); setCode('');
    await load();
    setNotice('Two-step verification is on.');
  });

  const disable = (): Promise<void> => run(async () => {
    if (!factorId || !window.confirm('Turn off two-step verification for your account?')) return;
    const result = await createSupabaseBrowserAuthClient().auth.mfa.unenroll({ factorId });
    if (result.error) throw result.error;
    await load();
    setNotice('Two-step verification is off.');
  });

  return <Card><CardHeader>Two-step verification</CardHeader><CardBody>
    <div className="max-w-lg space-y-3">
      {required && !factorId ? <p role="alert" className="text-sm font-semibold text-cui-danger">Administrators must turn on two-step verification before using the CRM.</p> : null}
      {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-sm text-green-800">{notice}</p> : null}
      {factorId === undefined ? <p role="status" className="text-sm text-cui-muted">Loading...</p>
        : factorId ? <>
          <p className="text-sm">On. You enter a code from your authenticator app each time you sign in.</p>
          {codes ? <div className="space-y-2 rounded border border-cui-border p-3">
            <p className="text-sm font-semibold">Save these recovery codes now. Each works once, and they will not be shown again.</p>
            <ul className="grid grid-cols-2 gap-1 font-mono text-sm">{codes.map((item) => <li key={item}>{item}</li>)}</ul>
            <button type="button" className="text-sm underline" onClick={() => { void navigator.clipboard.writeText(codes.join('\n')); setNotice('Recovery codes copied.'); }}>Copy codes</button>
            <button type="button" className="ml-3 text-sm underline" onClick={() => setCodes(null)}>I saved them</button>
          </div> : <form className="space-y-2" onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await workspaceFetch<{ codes: string[] }>('/api/account/mfa-recovery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current_password: password }) });
              setCodes(result.codes); setPassword(''); setRemaining(result.codes.length);
            });
          }}>
            <p className="text-sm">{remaining ? `${remaining} recovery codes left.` : 'No recovery codes yet.'} Use one if you lose your authenticator app.</p>
            <label className="block text-sm font-semibold">Current password<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={input} /></label>
            <button disabled={busy || !password} className="rounded border border-cui-primary px-3 py-2 text-sm font-semibold text-cui-primary disabled:opacity-50">{remaining ? 'Replace recovery codes' : 'Create recovery codes'}</button>
          </form>}          <button type="button" disabled={busy} onClick={() => void disable()} className="text-sm text-cui-danger underline disabled:opacity-50">Turn off</button>
        </> : enrollment ? <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
          <p className="text-sm">Scan this code with Google Authenticator, Microsoft Authenticator or a similar app, then enter the 6-digit code it shows.</p>
          <img src={enrollment.qr} alt="Authenticator QR code" width={176} height={176} className="rounded border border-cui-border bg-white p-2" />
          <p className="break-all text-xs text-cui-muted">Can't scan? Enter this key: <span className="font-mono">{enrollment.secret}</span></p>
          <label className="block text-sm font-semibold">Authentication code
            <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} className={input} /></label>
          <div className="flex gap-3">
            <button disabled={busy} className="rounded bg-cui-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Verifying...' : 'Turn on'}</button>
            <button type="button" disabled={busy} onClick={() => setEnrollment(null)} className="text-sm underline">Cancel</button>
          </div>
        </form> : <>
          <p className="text-sm">Off. Add a code from an authenticator app to protect your account if your password is stolen.</p>
          <button type="button" disabled={busy} onClick={() => void start()} className="rounded bg-cui-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Set up</button>
        </>}
    </div>
  </CardBody></Card>;
}
