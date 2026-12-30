import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { signWebsiteAdminHandoff, websiteAdminHandoffPage, WEBSITE_ADMIN_URL } from '../../../../lib/website-admin-sso';

export const dynamic = 'force-dynamic';

function sameOrigin(request: NextRequest): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = request.headers.get('origin');
  return !!origin && (origin === request.nextUrl.origin || origin === process.env.CRM_WEB_ORIGIN?.trim());
}

/** Signs the current CRM user into the website admin; the website still enforces its own team access. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!sameOrigin(request)) return NextResponse.json({ message: 'Open the website admin from this CRM.' }, { status: 403 });
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const secret = process.env.WEBSITE_ADMIN_SSO_SECRET ?? '';
  const email = session.user.email;
  if (secret.length < 32 || !email || !session.user.email_confirmed_at) return NextResponse.redirect(WEBSITE_ADMIN_URL, 303);
  const nonce = randomBytes(16).toString('base64');
  return new NextResponse(websiteAdminHandoffPage(signWebsiteAdminHandoff({ id: session.user.id, email }, secret), nonce), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; form-action https://www.shield-assurance.com; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}
