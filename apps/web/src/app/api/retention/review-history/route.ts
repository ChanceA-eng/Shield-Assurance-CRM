import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { databaseError, workspaceApiError } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { staffRecordScope } from '../../../../lib/staff-records';
import { mineFilter } from '../../../../lib/record-owners';
import { isUuid } from '../../../../lib/workspace-validation';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const scope = staffRecordScope(session.teamAccess, 'policies');
    if (!scope) throw new WorkspaceError('Account and policy access is required.', 403);
    const id = request.nextUrl.searchParams.get('id');
    if (!isUuid(id)) throw new WorkspaceError('Choose a valid renewal review.', 400);
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
    const review = await db.from('renewal_reviews').select('account_id').eq('id', id).maybeSingle();
    if (review.error) throw databaseError(review.error);
    if (!review.data) throw new WorkspaceError('Renewal review not found.', 404);
    if (scope === 'assigned') {
      const account = await db.from('clients').select('id').eq('id', review.data.account_id).or(mineFilter(session.user.id)).maybeSingle();
      if (account.error) throw databaseError(account.error);
      if (!account.data) throw new WorkspaceError('Renewal review not found.', 404);
    }
    const events: Array<{ id: string; event_type: string; to_status: string; created_at: string; snapshot: Record<string, unknown> }> = [];
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('renewal_review_events').select('id,event_type,to_status,created_at,snapshot')
        .eq('review_id', id).order('created_at', { ascending: false }).order('id').range(offset, offset + 499);
      if (result.error) throw databaseError(result.error);
      events.push(...result.data);
      if (result.data.length < 500) break;
    }
    return NextResponse.json({ events }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'retention/review-history');
  }
}
