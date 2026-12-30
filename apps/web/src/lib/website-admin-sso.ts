import { createHmac, randomBytes } from 'node:crypto';

export const WEBSITE_ADMIN_HANDOFF_URL = 'https://www.shield-assurance.com/api/crm-sso';
export const WEBSITE_ADMIN_URL = 'https://www.shield-assurance.com/admin/';
const HANDOFF_SECONDS = 60;

export function signWebsiteAdminHandoff(user: { id: string; email: string }, secret: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const payload = Buffer.from(JSON.stringify({
    iss: 'shield-crm', aud: 'shield-website-admin', sub: user.id, email: user.email.trim().toLowerCase(),
    iat, exp: iat + HANDOFF_SECONDS, jti: randomBytes(18).toString('base64url'),
  })).toString('base64url');
  return `v1.${payload}.${createHmac('sha256', secret).update(`v1.${payload}`).digest('base64url')}`;
}

/** Auto-posts the signed handoff so it never appears in a URL, history, or referrer. */
export function websiteAdminHandoffPage(token: string, nonce: string): string {
  const safeToken = token.replace(/[^A-Za-z0-9._-]/g, '');
  return `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Opening website admin</title>`
    + `<form method="post" action="${WEBSITE_ADMIN_HANDOFF_URL}"><input type="hidden" name="token" value="${safeToken}">`
    + `<noscript><button type="submit">Continue to website admin</button></noscript></form>`
    + `<script nonce="${nonce}">document.forms[0].submit()</script>`;
}
