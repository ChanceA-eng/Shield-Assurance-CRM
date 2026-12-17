import { describe, expect, it } from 'vitest';
import { mfaDecision, mfaEnabled } from './mfa-policy';

const base = { enabled: true, hasVerifiedFactor: false, level: 'aal1' as const, pathname: '/leads', isAdmin: async () => false };

describe('mfaDecision', () => {
  it('challenges enrolled users who have not completed the second step', async () => {
    expect(await mfaDecision({ ...base, hasVerifiedFactor: true })).toEqual({ decision: 'challenge', remind: false });
    expect(await mfaDecision({ ...base, hasVerifiedFactor: true, level: 'aal2' })).toEqual({ decision: 'allow', remind: false });
    expect(await mfaDecision({ ...base, hasVerifiedFactor: true, pathname: '/api/auth/mfa-recovery' })).toEqual({ decision: 'allow', remind: false });
  });
  it('forces administrators without a factor to enroll but keeps account setup reachable', async () => {
    const admin = { ...base, isAdmin: async () => true };
    expect(await mfaDecision(admin)).toEqual({ decision: 'enroll', remind: true });
    expect(await mfaDecision({ ...admin, pathname: '/account' })).toEqual({ decision: 'allow', remind: true });
  });
  it('only reminds other users and never gates when disabled', async () => {
    expect(await mfaDecision(base)).toEqual({ decision: 'allow', remind: true });
    expect(await mfaDecision({ ...base, enabled: false, hasVerifiedFactor: true })).toEqual({ decision: 'allow', remind: false });
    expect(mfaEnabled('false')).toBe(false);
    expect(mfaEnabled(undefined)).toBe(true);
  });
});
