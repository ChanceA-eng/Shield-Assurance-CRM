import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { leadResearchFacts } from '../../../../../lib/lead-research-facts';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { isUuid } from '../../../../../lib/workspace-validation';
import { databaseError, workspaceApiError } from '../../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../../lib/record-scope';

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const session = await getApiSession(_request);
  if (session.error) return session.error;
  try {
    const { id } = await context.params;
    if (!isUuid(id)) throw new WorkspaceError('A valid lead id is required.', 400);
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Database unavailable.', 503);
    const result = await db.rpc('get_record_business_research', { p_actor: session.user.id, p_type: 'lead', p_id: id });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ facts: leadResearchFacts(result.data) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    return workspaceApiError(failure, 'leads/research-facts');
  }
}
