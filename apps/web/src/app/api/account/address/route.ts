import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';

const limits = { street: 200, unit: 100, city: 100, region: 100, postal_code: 30, country: 100 } as const;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const result = await db.from('private_account_addresses').select('street,unit,city,region,postal_code,country')
      .eq('user_id', session.user.id).maybeSingle();
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ address: result.data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'account/address/read'); }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => !Object.prototype.hasOwnProperty.call(limits, key))
      || Object.entries(limits).some(([key, limit]) => typeof body[key] !== 'string' || (body[key] as string).length > limit)) {
      throw new WorkspaceError('Check the home address fields and try again.', 400);
    }
    const address = Object.fromEntries(Object.keys(limits).map((key) => [key, (body[key] as string).trim()]));
    const result = await db.from('private_account_addresses').upsert({ user_id: session.user.id, ...address }, { onConflict: 'user_id' });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ message: 'Home address saved.' });
  } catch (error) { return workspaceApiError(error, 'account/address/save'); }
}
