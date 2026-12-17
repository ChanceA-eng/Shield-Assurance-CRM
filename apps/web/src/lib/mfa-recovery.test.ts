import { describe, expect, it } from 'vitest';
import { generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode } from './mfa-recovery';

describe('recovery codes', () => {
  it('generates unique codes that normalize regardless of formatting', () => {
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
      expect(normalizeRecoveryCode(` ${code.toUpperCase()} `)).toBe(code.replace('-', ''));
    }
  });
  it('rejects malformed input and binds hashes to the user', () => {
    expect(normalizeRecoveryCode('short')).toBeNull();
    expect(normalizeRecoveryCode(42)).toBeNull();
    expect(hashRecoveryCode('a', 'abcdefghjk')).not.toBe(hashRecoveryCode('b', 'abcdefghjk'));
  });
});
