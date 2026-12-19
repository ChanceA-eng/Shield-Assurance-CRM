import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { getOwnGmailConnection, gmailRequest, type GmailConnection } from '../../../../lib/gmail-provider';
import { gmailAddresses, gmailContent, gmailHeader, gmailInlineAttachmentIds, gmailMessages } from '../../../../lib/gmail-sync';
import { sanitizeGmailHtml } from '../../../../lib/gmail-html';
import { WorkspaceError } from '../../../../lib/record-scope';
import { isRecord, isUuid } from '../../../../lib/workspace-validation';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import type { SupabaseClient } from '@supabase/supabase-js';
import { privateGmailReplyPreview } from '../../../../lib/private-gmail-send';

const headers = { 'Cache-Control': 'private, no-store' };
const threadId = (value: string): boolean => /^[a-zA-Z0-9_-]{1,128}$/.test(value);
export const maxDuration = 300;

async function mailbox(db: SupabaseClient, user: string): Promise<GmailConnection> {
  const connection = await getOwnGmailConnection(db, user);
  if (!connection || connection.status !== 'connected' || (!connection.private_read_enabled && !connection.sync_enabled)) {
    throw new WorkspaceError('Enable private Gmail inbox access in My Account.', 409);
  }
  return connection;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const connection = await mailbox(db, session.user.id);
    const contactSearch = request.nextUrl.searchParams.get('contacts');
    if (contactSearch !== null) {
      if (contactSearch.trim().length < 2 || contactSearch.length > 200) throw new WorkspaceError('Enter at least two characters to find a record.', 400);
      const result = await db.rpc('private_gmail_contacts', { p_actor: session.user.id, p_search: contactSearch });
      if (result.error) throw databaseError(result.error);
      return NextResponse.json({ contacts: result.data }, { headers });
    }
    const thread = request.nextUrl.searchParams.get('thread');
    if (thread) {
      if (!threadId(thread)) throw new WorkspaceError('Choose a valid Gmail conversation.', 400);
      const messages = gmailMessages(await gmailRequest(db, connection.id, `/threads/${encodeURIComponent(thread)}?format=full`));
      if (messages.some((message) => message.threadId !== thread)) throw new WorkspaceError('Gmail returned an inconsistent conversation.', 503);
      const inlineRequests = [...new Map(messages.flatMap((message) =>
        gmailInlineAttachmentIds(message.payload).map((attachmentId) => [`${message.id}:${attachmentId}`, {
          messageId: message.id, attachmentId,
        }] as const))).values()];
      if (inlineRequests.length > 12) throw new WorkspaceError('This Gmail conversation contains too many inline images. Review it in Gmail.', 422);
      const attachmentEntries = await Promise.all(inlineRequests.map(async (inline) => {
        const part = await gmailRequest(db, connection.id,
          `/messages/${encodeURIComponent(inline.messageId)}/attachments/${encodeURIComponent(inline.attachmentId)}`);
        if (!isRecord(part) || typeof part.data !== 'string') {
          throw new WorkspaceError('Gmail returned an invalid inline image. Review the message in Gmail.', 503);
        }
        if (Buffer.from(part.data, 'base64url').length > 2_000_000) {
          throw new WorkspaceError('A Gmail inline image exceeds the supported 2 MB size. Review it in Gmail.', 422);
        }
        return [`${inline.messageId}:${inline.attachmentId}`, part.data] as const;
      }));
      const attachmentBodies = new Map(attachmentEntries);
      const rows = messages.map((message) => {
        const localAttachmentBodies = new Map(gmailInlineAttachmentIds(message.payload).flatMap((attachmentId) => {
          const data = attachmentBodies.get(`${message.id}:${attachmentId}`);
          return data ? [[attachmentId, data] as const] : [];
        }));
        const content = gmailContent(message.payload, { includeHtml: true, attachmentBodies: localAttachmentBodies });
        return { id: message.id, from: gmailHeader(message, 'From'), to: gmailHeader(message, 'To'),
          outbound: gmailAddresses(gmailHeader(message, 'From')).includes(connection.email.toLowerCase()),
          subject: gmailHeader(message, 'Subject'), date: new Date(Number(message.internalDate)).toISOString(),
          ...content, html: sanitizeGmailHtml(content.html) };
      });
      let replyPreview = null;
      let replyUnavailable: string | null = null;
      try { replyPreview = privateGmailReplyPreview(thread, messages, connection.email); }
      catch (error) {
        if (!(error instanceof WorkspaceError) || error.status !== 422) throw error;
        replyUnavailable = error.message;
      }
      return NextResponse.json({ messages: rows, replyPreview, ...(replyUnavailable ? { replyUnavailable } : {}) }, { headers });
    }
    const token = request.nextUrl.searchParams.get('pageToken') ?? '';
    if (token.length > 512 || (token && !/^[a-zA-Z0-9_=-]+$/.test(token))) throw new WorkspaceError('Choose a valid Gmail page.', 400);
    const search = (request.nextUrl.searchParams.get('q') ?? '').trim();
    if (search.length > 200) throw new WorkspaceError('Search must be at most 200 characters.', 400);
    const query = new URLSearchParams({ labelIds: 'INBOX', maxResults: '10', ...(token ? { pageToken: token } : {}), ...(search ? { q: search } : {}) });
    const page = await gmailRequest(db, connection.id, `/threads?${query}`);
    if (!isRecord(page) || (page.threads !== undefined && !Array.isArray(page.threads))
      || (page.nextPageToken !== undefined && typeof page.nextPageToken !== 'string')) {
      throw new WorkspaceError('Gmail returned an invalid inbox.', 503);
    }
    const threads: Array<{ id: string; from: string; subject: string; date: string; snippet: string; unread: boolean; participants: string[] }> = [];
    for (const item of page.threads ?? []) {
      if (!isRecord(item) || typeof item.id !== 'string' || !threadId(item.id)) throw new WorkspaceError('Gmail returned an invalid conversation.', 503);
      const messages = gmailMessages(await gmailRequest(db, connection.id, `/threads/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject`));
      const latest = messages[messages.length - 1];
      if (!latest) throw new WorkspaceError('Gmail returned an empty conversation.', 503);
      const participants = [...new Set(messages.flatMap((message) => ['From', 'To', 'Cc']
        .flatMap((field) => gmailAddresses(gmailHeader(message, field)))).filter((address) => address !== connection.email))];
      threads.push({ id: item.id, from: gmailHeader(latest, 'From'), subject: gmailHeader(latest, 'Subject'),
        date: new Date(Number(latest.internalDate)).toISOString(), snippet: typeof item.snippet === 'string' ? item.snippet.slice(0, 500) : '',
        unread: messages.some((message) => message.labelIds?.includes('UNREAD')), participants });
    }
    const addresses = [...new Set(threads.flatMap((item) => item.participants))];
    if (addresses.length > 200) throw new WorkspaceError('This inbox page has too many participants. Search Gmail to narrow the results.', 422);
    const matches = addresses.length ? await db.rpc('private_gmail_matches', { p_actor: session.user.id, p_emails: addresses }) : null;
    if (matches?.error) throw databaseError(matches.error);
    const known = new Set((matches?.data ?? []).map((item: { email: string }) => item.email));
    return NextResponse.json({ email: connection.email, sharedSync: connection.sync_enabled,
      threads: threads.map(({ participants, ...item }) => ({ ...item, isContact: participants.some((address) => known.has(address)) })),
      nextPageToken: page.nextPageToken ?? null }, { headers });
  } catch (error) {
    return workspaceApiError(error, 'gmail/private');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const input = await workspaceBody(request);
    if (typeof input.thread !== 'string' || !threadId(input.thread)
      || (input.type !== 'lead' && input.type !== 'client') || !isUuid(input.record)
      || input.confirmShare !== true) throw new WorkspaceError('Choose a record and confirm sharing this conversation.', 400);
    const connection = await mailbox(db, session.user.id);
    const messages = gmailMessages(await gmailRequest(db, connection.id, `/threads/${encodeURIComponent(input.thread)}?format=full`));
    if (messages.length === 0 || messages.length > 100) throw new WorkspaceError('This conversation must contain 1–100 messages to link.', 422);
    if (messages.some((message) => message.threadId !== input.thread)) throw new WorkspaceError('Gmail returned an inconsistent conversation.', 503);
    const rows = messages.map((message) => {
      const from = gmailAddresses(gmailHeader(message, 'From'));
      const to = gmailAddresses(gmailHeader(message, 'To'));
      if (from.length !== 1) throw new WorkspaceError('A message has an invalid sender. Review it in Gmail.', 422);
      const content = gmailContent(message.payload);
      return { id: message.id, direction: from[0] === connection.email ? 'outbound' : 'inbound',
        from: from[0], to: to[0] ?? connection.email, subject: gmailHeader(message, 'Subject'),
        body: content.text, attachments: content.attachments, sent_at: new Date(Number(message.internalDate)).toISOString(),
        rfc_message_id: gmailHeader(message, 'Message-ID'), in_reply_to: gmailHeader(message, 'In-Reply-To'),
        references: gmailHeader(message, 'References') };
    });
    if (Buffer.byteLength(JSON.stringify(rows), 'utf8') > 5_000_000) throw new WorkspaceError('This conversation is too large to link. Review it in Gmail.', 422);
    const result = await db.rpc('link_private_gmail_thread', {
      p_actor: session.user.id, p_connection: connection.id, p_thread: input.thread,
      p_type: input.type, p_record: input.record, p_messages: rows,
    });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ linked: result.data }, { headers });
  } catch (error) {
    return workspaceApiError(error, 'gmail/private-link');
  }
}
