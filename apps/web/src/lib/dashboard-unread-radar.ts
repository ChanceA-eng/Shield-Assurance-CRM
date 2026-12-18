import type { SupabaseClient } from '@supabase/supabase-js';
import { parseConversationKey } from './conversations';
import { WorkspaceError } from './record-scope';
import { databaseError } from './workspace-api';
import { isRecord, isUuid } from './workspace-validation';
import { readableEmail } from './email-text';

export interface UnreadRadarPreview {
  key: string;
  href: string;
  name: string;
  snippet: string;
  timestamp: string | null;
  unread: boolean;
  replyStatus: 'waiting' | 'uncertain' | null;
}

export interface UnreadRadar {
  unread: number;
  waiting: { status: 'known_minimum'; count: number };
  uncertain: number;
  channels: readonly ['email', 'sms'];
  previews: UnreadRadarPreview[];
}

/**
 * Waiting is a recorded-history minimum. Any later outbound or ambiguous timestamp
 * is uncertain, irrespective of delivery metadata. Use the authenticated actor and
 * a service client; responses must be private, no-store.
 */
export async function loadDashboardUnreadRadar(
  db: SupabaseClient, actorId: string, agentId: string = actorId,
): Promise<UnreadRadar> {
  if (!isUuid(actorId) || !isUuid(agentId)) throw new WorkspaceError('Choose a valid agent.', 400);
  const { data, error } = await db.rpc('dashboard_unread_radar', { p_actor: actorId, p_agent: agentId });
  if (error) throw databaseError(error);
  const value: unknown = data;
  const validCount = (count: unknown): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  if (!isRecord(value) || !validCount(value.unread) || !validCount(value.waiting) || !validCount(value.uncertain)
    || !Array.isArray(value.previews) || value.previews.length > 5) {
    throw new WorkspaceError('The unread radar could not be loaded.', 500);
  }
  const seen = new Set<string>();
  const previews = value.previews.map((row: unknown): UnreadRadarPreview => {
    if (!isRecord(row) || typeof row.conversation_key !== 'string' || typeof row.name !== 'string'
      || typeof row.snippet !== 'string' || typeof row.subject !== 'string' || (row.channel !== 'email' && row.channel !== 'sms')
      || (row.sent_at !== null && typeof row.sent_at !== 'string')
      || typeof row.unread !== 'boolean'
      || (row.reply_status !== null && row.reply_status !== 'waiting' && row.reply_status !== 'uncertain')
      || (!row.unread && row.reply_status === null)) {
      throw new WorkspaceError('The unread radar could not be loaded.', 500);
    }
    const ref = parseConversationKey(row.conversation_key);
    if (!ref || ref.kind === 'unmatched' || seen.has(row.conversation_key)) {
      throw new WorkspaceError('The unread radar could not be loaded.', 500);
    }
    seen.add(row.conversation_key);
    return {
      key: row.conversation_key,
      href: `/communication?conversation=${encodeURIComponent(row.conversation_key)}`,
      name: row.name,
      snippet: ((row.channel === 'email' && row.subject.trim()) || readableEmail(row.snippet).text.split('\n').find((line) => line.trim()) || '')
        .replace(/\s+/g, ' ').trim().slice(0, 120),
      timestamp: row.sent_at,
      unread: row.unread,
      replyStatus: row.reply_status,
    };
  });
  if (previews.filter((row) => row.unread).length > value.unread
    || previews.filter((row) => row.replyStatus === 'waiting').length > value.waiting
    || previews.filter((row) => row.replyStatus === 'uncertain').length > value.uncertain) {
    throw new WorkspaceError('The unread radar could not be loaded.', 500);
  }
  return { unread: value.unread, waiting: { status: 'known_minimum', count: value.waiting },
    uncertain: value.uncertain, channels: ['email', 'sms'], previews };
}
