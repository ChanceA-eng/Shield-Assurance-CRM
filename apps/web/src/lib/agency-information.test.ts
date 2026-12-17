import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { GET, PUT } from '../app/api/settings/agency-information/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { parseAgencyInformation, readAgencyTagFields } from './agency-information';
import { EMPTY_AGENCY_INFORMATION } from './agency-information-fields';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const userId = 'c5b14c2b-5527-4a2d-b395-e0a04a4f6dd2';
const details = { ...EMPTY_AGENCY_INFORMATION, address: 'Example address', email: 'agency@example.invalid',
  ein: 'test-ein', phone: '555-0100', websites: 'https://example.invalid' };
let role: string;
let calls: Array<{ url: URL; body: Record<string, unknown> | null }>;
let conflict: boolean;
const request = (method: string, value?: unknown) => new NextRequest('http://localhost/api/settings/agency-information', {
  method, ...(value === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }),
});

beforeEach(() => {
  role = 'owner'; calls = []; conflict = false;
  const db = createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
      calls.push({ url, body });
      if (url.pathname.endsWith('/agency_members')) return Response.json({ user_id: userId, role, active: true });
      if (url.pathname.endsWith('/agency_information')) return Response.json(url.searchParams.get('select')?.includes('ein')
        ? { ...details, revision: 1 } : Object.fromEntries(Object.entries(details).filter(([key]) => key !== 'ein')));
      if (url.pathname.endsWith('/save_agency_information')) return conflict
        ? Response.json({ code: '40001', message: 'Conflict' }, { status: 409 }) : Response.json(2);
      return Response.json({ message: 'Unexpected request' }, { status: 500 });
    } },
  });
  vi.mocked(getSupabaseServerClient).mockReturnValue(db);
  vi.mocked(getApiSession).mockResolvedValue({
    user: { id: userId, aud: 'authenticated', created_at: '', app_metadata: {}, user_metadata: {} }, error: null,
    teamAccess: { mode: 'restricted', grants: { 'agency.manage': 'agency' } },
  });
});

describe('agency information', () => {
  it('only lets active owners and administrators read or save, and checks revisions', async () => {
    expect((await GET(request('GET'))).status).toBe(200);
    expect((await PUT(request('PUT', { details, revision: 1 }))).status).toBe(200);
    expect(calls.find((call) => call.url.pathname.endsWith('/save_agency_information'))?.body)
      .toMatchObject({ p_actor: userId, p_details: details, p_revision: 1 });
    conflict = true;
    expect((await PUT(request('PUT', { details, revision: 1 }))).status).toBe(409);
    role = 'agent'; calls = [];
    expect((await GET(request('GET'))).status).toBe(403);
    expect((await PUT(request('PUT', { details, revision: 1 }))).status).toBe(403);
    expect(calls.some((call) => call.url.pathname.endsWith('/agency_information'))).toBe(false);
  });
  it('does not fetch or expose EIN through signature fields', async () => {
    const fields = await readAgencyTagFields(getSupabaseServerClient()!);
    expect(fields).toMatchObject({ agency_address: details.address, agency_phone: details.phone, agency_website: details.websites });
    expect(JSON.stringify(fields)).not.toContain(details.ein);
    expect(calls.at(-1)?.url.searchParams.get('select')).not.toContain('ein');
  });
  it('validates contact information and rejects unsafe websites', () => {
    expect(parseAgencyInformation(details)).toEqual(details);
    expect(() => parseAgencyInformation({ ...details, email: 'not-an-email' })).toThrow('email');
    expect(() => parseAgencyInformation({ ...details, websites: 'javascript:alert(1)' })).toThrow('HTTPS');
    expect(() => parseAgencyInformation({ ...details, websites: 'https://user:password@example.invalid' })).toThrow('HTTPS');
  });
});
