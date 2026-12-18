import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { googlePlacesCap, googlePlacesKey, reserveGooglePlacesRequest } from '../../../../../lib/google-places';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../../lib/workspace-validation';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const body = await workspaceBody(request);
    if (!isUuid(body.sessionToken) || !['suggest', 'details'].includes(String(body.action))) {
      throw new WorkspaceError('Enter a valid address search.', 400);
    }
    const input = body.action === 'suggest' ? body.input : body.placeId;
    if (typeof input !== 'string' || (body.action === 'suggest'
      ? input.trim().length < 4 || input.length > 200
      : !/^[\w-]{10,300}$/.test(input))) throw new WorkspaceError('Enter a valid address search.', 400);
    const key = googlePlacesKey();
    if (!key) throw new WorkspaceError('Address lookup needs GOOGLE_PLACES_API_KEY. Enter the address manually.', 503);
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Address lookup is unavailable. Enter the address manually.', 503);
    await reserveGooglePlacesRequest(db, googlePlacesCap());
    const suggest = body.action === 'suggest';
    const url = suggest ? 'https://places.googleapis.com/v1/places:autocomplete'
      : `https://places.googleapis.com/v1/places/${encodeURIComponent(input)}?sessionToken=${encodeURIComponent(body.sessionToken)}`;
    const response = await fetch(url, {
      method: suggest ? 'POST' : 'GET', signal: AbortSignal.timeout(10000), cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': suggest ? 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text' : 'addressComponents' },
      ...(suggest ? { body: JSON.stringify({ input: input.trim(), sessionToken: body.sessionToken,
        includedRegionCodes: ['us'], includedPrimaryTypes: ['street_address', 'premise'] }) } : {}),
    });
    if (!response.ok) throw new WorkspaceError(response.status === 403
      ? 'Enable Places API (New) and check GOOGLE_PLACES_API_KEY restrictions. Enter the address manually.'
      : `Google Maps address lookup failed (HTTP ${response.status}). Enter the address manually.`, 502);
    const data: unknown = await response.json();
    if (!isRecord(data)) throw new WorkspaceError('Google Maps returned an invalid address. Enter it manually.', 502);
    if (suggest) {
      const suggestions = Array.isArray(data.suggestions) ? data.suggestions.flatMap((item: unknown) => {
        if (!isRecord(item) || !isRecord(item.placePrediction) || !isRecord(item.placePrediction.text)
          || typeof item.placePrediction.placeId !== 'string' || typeof item.placePrediction.text.text !== 'string') return [];
        return [{ id: item.placePrediction.placeId, label: item.placePrediction.text.text }];
      }) : [];
      return NextResponse.json({ suggestions }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const components: unknown[] = Array.isArray(data.addressComponents) ? data.addressComponents : [];
    const part = (type: string, short = false): string => {
      const item = components.find((value) => isRecord(value) && Array.isArray(value.types) && value.types.includes(type));
      if (!isRecord(item)) return '';
      const text = short ? item.shortText : item.longText;
      return typeof text === 'string' ? text : '';
    };
    const street = [part('street_number'), part('route')].filter(Boolean).join(' ');
    if (!street || !part('street_number') || !part('route')) throw new WorkspaceError('Select a complete street address or enter it manually.', 422);
    const unit = part('subpremise');
    const zip = [part('postal_code'), part('postal_code_suffix')].filter(Boolean).join('-');
    return NextResponse.json({ street: unit ? `${street}, ${unit}` : street,
      city: part('locality') || part('postal_town') || part('sublocality_level_1'),
      state: part('administrative_area_level_1', true), zip }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'leads/intake/address'); }
}
