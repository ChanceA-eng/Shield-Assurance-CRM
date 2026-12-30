import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isWebsiteAdminPortal } from './carrier-portals';
import { signWebsiteAdminHandoff, websiteAdminHandoffPage } from './website-admin-sso';

describe('website admin sign-in handoff', () => {
  it('signs a short-lived, single-use claim the website can verify', () => {
    const secret = 'k'.repeat(40);
    const token = signWebsiteAdminHandoff({ id: 'user-1', email: ' Agent@Example.org ' }, secret, 1_700_000_000_000);
    const [version, payload, signature] = token.split('.');
    expect(signature).toBe(createHmac('sha256', secret).update(`${version}.${payload}`).digest('base64url'));
    const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(claims).toMatchObject({ iss: 'shield-crm', aud: 'shield-website-admin', sub: 'user-1', email: 'agent@example.org', iat: 1_700_000_000, exp: 1_700_000_060 });
    expect(String(claims.jti).length).toBeGreaterThanOrEqual(16);
    expect(signWebsiteAdminHandoff({ id: 'user-1', email: 'a@b.co' }, secret)).not.toBe(signWebsiteAdminHandoff({ id: 'user-1', email: 'a@b.co' }, secret));
  });

  it('posts the token instead of placing it in a URL', () => {
    const page = websiteAdminHandoffPage('v1.abc."><script>.sig', 'n0nce');
    expect(page).toContain('method="post" action="https://www.shield-assurance.com/api/crm-sso"');
    expect(page).toContain('value="v1.abc.script.sig"');
    expect(page).toContain('<script nonce="n0nce">');
  });

  it('routes only the agency website admin through the handoff', () => {
    expect(isWebsiteAdminPortal('https://www.shield-assurance.com/admin/')).toBe(true);
    expect(isWebsiteAdminPortal('https://shield-assurance.com/admin')).toBe(true);
    expect(isWebsiteAdminPortal('https://www.shield-assurance.com/quote/')).toBe(false);
    expect(isWebsiteAdminPortal('https://shield-assurance.com.evil.test/admin/')).toBe(false);
    expect(isWebsiteAdminPortal('http://www.shield-assurance.com/admin/')).toBe(false);
  });
});
