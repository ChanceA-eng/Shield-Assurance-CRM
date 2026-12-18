import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/leads/intake/address/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { googlePlacesKey, reserveGooglePlacesRequest } from './google-places';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./google-places', () => ({ googlePlacesKey: vi.fn(() => 'test-key'), googlePlacesCap: vi.fn(() => 10), reserveGooglePlacesRequest: vi.fn() }));
const token = '10000000-0000-4000-8000-000000000001';
const request = (body: Record<string, unknown>) => new NextRequest('http://localhost/api/leads/intake/address', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getApiSession).mockResolvedValue({ user: { id: token }, error: null } as Awaited<ReturnType<typeof getApiSession>>);
  vi.mocked(getSupabaseServerClient).mockReturnValue({} as ReturnType<typeof getSupabaseServerClient>);
  vi.mocked(googlePlacesKey).mockReturnValue('test-key');
});
afterEach(() => vi.unstubAllGlobals());

it('returns only address predictions and reserves a request', async () => {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ suggestions: [
    { placePrediction: { placeId: 'ChIJ1234567890', text: { text: '123 Example St, Tucson, AZ' } } },
    { queryPrediction: { text: { text: 'not an address' } } },
  ] }));
  vi.stubGlobal('fetch', fetcher);
  const response = await POST(request({ action: 'suggest', input: '123 Example', sessionToken: token }));
  expect(await response.json()).toEqual({ suggestions: [{ id: 'ChIJ1234567890', label: '123 Example St, Tucson, AZ' }] });
  expect(reserveGooglePlacesRequest).toHaveBeenCalledOnce();
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ includedRegionCodes: ['us'], sessionToken: token });
});

it('returns structured address components without inventing missing fields', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ addressComponents: [
    { types: ['street_number'], longText: '123' }, { types: ['route'], longText: 'Example St' },
    { types: ['locality'], longText: 'Tucson' }, { types: ['administrative_area_level_1'], shortText: 'AZ' },
    { types: ['postal_code'], longText: '85701' },
  ] })));
  const response = await POST(request({ action: 'details', placeId: 'ChIJ1234567890', sessionToken: token }));
  expect(await response.json()).toEqual({ street: '123 Example St', city: 'Tucson', state: 'AZ', zip: '85701' });
});

it('rejects invalid input and missing provider configuration without spending quota', async () => {
  expect((await POST(request({ action: 'details', placeId: '../forged', sessionToken: token }))).status).toBe(400);
  vi.mocked(googlePlacesKey).mockReturnValue(null);
  expect((await POST(request({ action: 'suggest', input: '123 Example', sessionToken: token }))).status).toBe(503);
  expect(reserveGooglePlacesRequest).not.toHaveBeenCalled();
});

it('surfaces provider and incomplete-address failures instead of inventing an address', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
  const denied = await POST(request({ action: 'suggest', input: '123 Example', sessionToken: token }));
  expect(await denied.json()).toMatchObject({ message: expect.stringContaining('Places API (New)') });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ addressComponents: [{ types: ['route'], longText: 'Example St' }] })));
  const incomplete = await POST(request({ action: 'details', placeId: 'ChIJ1234567890', sessionToken: token }));
  expect(incomplete.status).toBe(422);
});
