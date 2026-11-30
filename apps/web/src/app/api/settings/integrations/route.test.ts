import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { GET } from './route';
import { getApiSession } from '../../../../lib/api-auth';
import { emailConnectionStatus } from '../../../../lib/email-setup';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';

vi.mock('../../../../lib/api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('../../../../lib/email-setup', () => ({ emailConnectionStatus: vi.fn() }));
vi.mock('../../../../lib/supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getApiSession).mockResolvedValue({ user: { id: '00000000-0000-4000-8000-000000000001' } as User, error: null, teamAccess: { mode: 'legacy' } });
  vi.mocked(getSupabaseServerClient).mockReturnValue({} as SupabaseClient);
});
afterEach(() => vi.unstubAllGlobals());

describe('integration status authorization', () => {
  it('requires an authenticated API session before checking providers', async () => {
    vi.mocked(getApiSession).mockResolvedValue({
      user: null,
      error: NextResponse.json({ message: 'Sign in required.' }, { status: 401 }),
    });
    const response = await GET(new NextRequest('http://localhost/api/settings/integrations'));
    expect(response.status).toBe(401);
    expect(emailConnectionStatus).not.toHaveBeenCalled();
  });

  it('restricts provider details to members with integration access', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user: { id: '00000000-0000-4000-8000-000000000001' } as User, error: null, teamAccess: { mode: 'restricted', grants: {} } });
    const response = await GET(new NextRequest('http://localhost/api/settings/integrations'));
    expect(response.status).toBe(403);
    expect(emailConnectionStatus).not.toHaveBeenCalled();
  });

  it('checks email separately without waiting for database and Gmail status queries', async () => {
    vi.mocked(emailConnectionStatus).mockResolvedValue({ sender: '', replyTo: '', domain: '', inboundAddress: '', replyVerifiedAt: null, latestTest: null,
      sendingEnabled: true, domainStatus: 'verified', issues: [], replyReady: true });
    const response = await GET(new NextRequest('http://localhost/api/settings/integrations?section=email'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ integrations: [{ id: 'resend', state: 'healthy' }] });
  });

  it('rejects unknown status sections', async () => {
    const response = await GET(new NextRequest('http://localhost/api/settings/integrations?section=unknown'));
    expect(response.status).toBe(400);
    expect(emailConnectionStatus).not.toHaveBeenCalled();
  });

  it('checks other integrations without calling the email provider', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
    vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://db.example.invalid', 'test-key', {
      global: { fetch }, auth: { persistSession: false, autoRefreshToken: false },
    }));
    const response = await GET(new NextRequest('http://localhost/api/settings/integrations?section=other'));
    expect(response.status).toBe(200);
    expect((await response.json()).integrations.map((item: { id: string }) => item.id)).toEqual(['database', 'gmail', 'openai']);
    expect(emailConnectionStatus).not.toHaveBeenCalled();
  });
});
