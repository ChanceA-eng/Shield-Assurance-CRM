export type MfaDecision = 'allow' | 'challenge' | 'enroll';

export const MFA_REMINDER_HEADER = 'x-crm-mfa-reminder';
const MFA_RECOVERY_PATH = '/api/auth/mfa-recovery';

export interface MfaInput {
  enabled: boolean;
  hasVerifiedFactor: boolean;
  level: string | null | undefined;
  isAdmin: () => Promise<boolean>;
  pathname: string;
}

/** Pages and APIs an administrator may use before enrolling, so they can finish setup. */
export function mfaEnrollmentPath(pathname: string): boolean {
  return pathname === '/account' || pathname.startsWith('/api/account') || pathname.startsWith('/api/auth/')
    || pathname.startsWith('/_next/') || pathname === '/login';
}

export function mfaEnabled(env: string | undefined): boolean {
  return env !== 'false';
}

export async function mfaDecision(input: MfaInput): Promise<{ decision: MfaDecision; remind: boolean }> {
  if (!input.enabled) return { decision: 'allow', remind: false };
  if (input.hasVerifiedFactor) {
    if (input.level !== 'aal2' && input.pathname === MFA_RECOVERY_PATH) return { decision: 'allow', remind: false };
    return { decision: input.level === 'aal2' ? 'allow' : 'challenge', remind: false };
  }
  if (await input.isAdmin()) return { decision: mfaEnrollmentPath(input.pathname) ? 'allow' : 'enroll', remind: true };
  return { decision: 'allow', remind: true };
}
