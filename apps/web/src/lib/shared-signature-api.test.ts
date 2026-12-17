import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { PUT as saveAgencySignature } from '../app/api/settings/agency-signature/route';
import { GET as readPreferences, PATCH as savePreferences } from '../app/api/account/signature-settings/route';
import { getAgentEmailSender, getAgentSignatureFields, getAgentSignatureTemplate } from './agent-email-sender';
import { DEFAULT_OUTREACH_SENDER } from '@crm/shared';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./agent-email-sender', () => ({ getAgentEmailSender: vi.fn(), getAgentSignatureFields: vi.fn(), getAgentSignatureTemplate: vi.fn() }));

const user: User = { id: '10000000-0000-4000-8000-000000000001', aud: 'authenticated', app_metadata: {},
  user_metadata: { signature: 'My signature' }, created_at: '2026-01-01' };
const rows = [{ id: 'row', background: '#ffffff', columns: [[{ id: 'body', type: 'body', color: '#263238',
  background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' }]] }];
const req = (url: string, method: string, body: unknown) => new NextRequest(`http://localhost${url}`, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
let calls: Array<{ path: string; body: Record<string, unknown> }>;
let conflict: boolean;
let personalPreference: boolean;
let agencyAvailable: boolean;

beforeEach(() => {
  calls = []; conflict = false; personalPreference = false; agencyAvailable = true;
  vi.mocked(getAgentEmailSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, signature: 'Agency signature' });
  vi.mocked(getAgentSignatureFields).mockResolvedValue({ agent_name: 'Agent', agent_role: 'Advisor', agency_name: 'Agency', agent_email: 'agent@example.invalid', agent_phone: '555' });
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'agency.manage': 'agency' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false }, global: { fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (path.endsWith('/rpc/save_agency_email_signature')) return conflict
        ? Response.json({ code: '40001', message: 'Conflict' }, { status: 409 }) : Response.json(2);
      if (path.endsWith('/agency_email_signature')) return Response.json(agencyAvailable ? { body: '{{agent_name}}', rows, revision: 1 } : null);
      if (path.endsWith('/email_signature_preferences') && init?.method === 'GET') return Response.json({
        use_personal: personalPreference, display_name: '', job_title: '',
      });
      return Response.json(null);
    } },
  }));
});

describe('shared signature access', () => {
  it('saves with an expected revision and rejects concurrent changes', async () => {
    const body = { body: '{{agent_name}}', rows, revision: 1 };
    expect((await saveAgencySignature(req('/api/settings/agency-signature', 'PUT', body))).status).toBe(200);
    expect(calls[0]?.body).toMatchObject({ p_actor: user.id, p_revision: 1 });
    conflict = true;
    expect((await saveAgencySignature(req('/api/settings/agency-signature', 'PUT', body))).status).toBe(409);
  });
  it('denies non-managers and invalid designs before writing', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {} } });
    expect((await saveAgencySignature(req('/api/settings/agency-signature', 'PUT', { body: 'Hello', rows, revision: 0 }))).status).toBe(403);
    expect(calls).toHaveLength(0);
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
    expect((await saveAgencySignature(req('/api/settings/agency-signature', 'PUT', { body: '{{customer}}', rows, revision: 0 }))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('binds personal preferences to the signed-in user and rejects a supplied user id', async () => {
    const preferences = { use_personal: true, display_name: 'Agent', job_title: 'Advisor' };
    expect((await savePreferences(req('/api/account/signature-settings', 'PATCH', { ...preferences, user_id: 'other' }))).status).toBe(400);
    expect(calls).toHaveLength(0);
    expect((await savePreferences(req('/api/account/signature-settings', 'PATCH', preferences))).status).toBe(200);
    expect(calls[0]?.body).toMatchObject({ user_id: user.id, ...preferences });
  });
  it('returns the agency fallback when a stale personal preference exists', async () => {
    personalPreference = true;
    vi.mocked(getApiSession).mockResolvedValue({ user: { ...user, user_metadata: {} }, error: null, teamAccess: { mode: 'legacy' } });
    const response = await readPreferences(new NextRequest('http://localhost/api/account/signature-settings'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ preferences: { use_personal: true }, signature: 'Agency signature' });
  });
  it('returns sender fields for a non-cacheable preview', async () => {
    const response = await readPreferences(new NextRequest('http://localhost/api/account/signature-settings?source=fields'));
    expect(await response.json()).toMatchObject({ fields: { agent_name: 'Agent', agent_email: 'agent@example.invalid' } });
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('returns unresolved personal signature fields for inserting into a reusable template', async () => {
    vi.mocked(getAgentSignatureTemplate).mockResolvedValue({ signature: '{{agent_name}}' });
    const response = await readPreferences(new NextRequest('http://localhost/api/account/signature-settings?source=template'));
    expect(await response.json()).toEqual({ signature: '{{agent_name}}' });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(getAgentSignatureTemplate).toHaveBeenCalledWith(expect.anything(), user.id, { allowUnsavedProfile: true });
  });
  it('returns the unfilled agency design without falling back to a personal signature', async () => {
    const url = new NextRequest('http://localhost/api/account/signature-settings?source=agency');
    expect(await (await readPreferences(url)).json()).toMatchObject({ signature: '{{agent_name}}', signatureRows: rows });
    agencyAvailable = false;
    expect(await (await readPreferences(url)).json()).toMatchObject({ sharedAvailable: false, signature: '' });
  });
});
