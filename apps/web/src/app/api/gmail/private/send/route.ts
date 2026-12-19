import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  emailDesignErrors, hasSignatureRow, hasUnresolvedSalesFields,
  parseEmailDesign, type EmailDesign,
} from '@crm/shared';
import { apiActorName, getApiSession } from '../../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { getOwnGmailConnection, gmailRequest } from '../../../../../lib/gmail-provider';
import { gmailMessages } from '../../../../../lib/gmail-sync';
import { agentMime } from '../../../../../lib/agent-email';
import { getAgentEmailSender, getAgentSignatureFields } from '../../../../../lib/agent-email-sender';
import { signatureDesignFields, signatureDesignHasFields } from '../../../../../lib/signature-fields';
import { messageDocument } from '../../../../../lib/email-formatting';
import { templateSnapshot } from '../../../../../lib/sales-templates';
import {
  matchesPrivateGmailReplyPreview, privateGmailAddress, privateGmailReplyPreview,
  type PrivateGmailReplyPreview,
} from '../../../../../lib/private-gmail-send';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../../lib/workspace-validation';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OutboundEmail } from '../../../../../lib/email-adapter';

const headers = { 'Cache-Control': 'private, no-store' };
const threadIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const bodyLimit = 200_000;

interface AcceptedMessage { id: string; threadId: string }

function providerMessage(value: unknown): AcceptedMessage {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id || typeof value.threadId !== 'string'
    || !threadIdPattern.test(value.threadId)) throw new WorkspaceError('Gmail acceptance could not be confirmed. Do not resend.', 503);
  return { id: value.id, threadId: value.threadId };
}

function replyMetadata(value: unknown): PrivateGmailReplyPreview {
  if (!isRecord(value) || Object.keys(value).length !== 5
    || typeof value.threadId !== 'string' || !threadIdPattern.test(value.threadId)
    || typeof value.to !== 'string' || typeof value.subject !== 'string'
    || typeof value.inReplyTo !== 'string' || typeof value.references !== 'string') {
    throw new WorkspaceError('Refresh the Gmail conversation before replying.', 400);
  }
  return {
    threadId: value.threadId, to: value.to, subject: value.subject,
    inReplyTo: value.inReplyTo, references: value.references,
  };
}

function sendResult(requestId: string, messageId: string, threadId: string, rfcMessageId: string): NextResponse {
  return NextResponse.json({ status: 'sent', requestId, threadId, gmailMessageId: messageId, rfcMessageId }, { status: 200, headers });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });

  let requestId = '';
  try {
    const input = await workspaceBody(request);
    requestId = typeof input.requestId === 'string' ? input.requestId : '';
    if (!isUuid(requestId)) throw new WorkspaceError('A valid requestId UUID is required.', 400);
    if (input.mode !== 'new' && input.mode !== 'reply') throw new WorkspaceError('Choose a new email or a reply.', 400);
    const allowed = input.mode === 'new'
      ? ['requestId', 'mode', 'to', 'subject', 'body', 'bodyDocument', 'emailDesign', 'sales_template', 'useSignature']
      : ['requestId', 'mode', 'replyPreview', 'body', 'bodyDocument', 'emailDesign', 'sales_template', 'useSignature'];
    if (Object.keys(input).some((key) => !allowed.includes(key))) throw new WorkspaceError('The send request contains unsupported fields.', 400);
    const body = typeof input.body === 'string' ? input.body.trim() : '';
    if (!body || body.length > bodyLimit) throw new WorkspaceError('Email body must contain 1–200,000 characters.', 400);
    const bodyDocument = messageDocument(input.bodyDocument, body);
    if (input.useSignature !== undefined && typeof input.useSignature !== 'boolean') {
      throw new WorkspaceError('Choose whether to include your Shield signature.', 400);
    }
    const useSignature = input.useSignature === true;
    if (input.emailDesign !== undefined && emailDesignErrors(input.emailDesign).length) {
      throw new WorkspaceError(emailDesignErrors(input.emailDesign).join(' '), 400);
    }

    const connection = await getOwnGmailConnection(db, session.user.id);
    if (!connection || connection.status !== 'connected') throw new WorkspaceError('Connect your own Gmail mailbox before sending.', 409);

    let to: string;
    let subject: string;
    let threadId: string | undefined;
    let reply: { messageId: string; references: string } | undefined;
    let preview: PrivateGmailReplyPreview | undefined;
    if (input.mode === 'reply') {
      preview = replyMetadata(input.replyPreview);
      threadId = preview.threadId;
      to = privateGmailAddress(preview.to) ?? '';
      if (!to || to !== preview.to || preview.subject.length > 900 || /[\r\n]/.test(preview.subject)) {
        throw new WorkspaceError('Refresh the Gmail conversation before replying.', 400);
      }
      subject = preview.subject;
      reply = { messageId: preview.inReplyTo, references: preview.references };
    } else {
      const recipient = privateGmailAddress(input.to);
      if (!recipient) throw new WorkspaceError('Enter one valid recipient email address.', 400);
      if (typeof input.subject !== 'string' || !input.subject.trim() || input.subject.trim().length > 900
        || /[\r\n]/.test(input.subject)) throw new WorkspaceError('Enter a subject of at most 900 characters without line breaks.', 400);
      to = recipient;
      subject = input.subject.trim();
    }
    if (hasUnresolvedSalesFields(subject) || hasUnresolvedSalesFields(body)) {
      throw new WorkspaceError('Complete the template details before sending.', 400);
    }

    let provenance: Awaited<ReturnType<typeof templateSnapshot>>;
    try { provenance = await templateSnapshot(db, input.sales_template); }
    catch (error) { throw error instanceof WorkspaceError ? error : new WorkspaceError('The selected email template could not be verified.', 400); }
    let requestedDesign: EmailDesign | undefined;
    try { requestedDesign = parseEmailDesign(input.emailDesign); }
    catch (error) { throw new WorkspaceError(error instanceof Error ? error.message : 'Choose a valid email design.', 400); }
    if (provenance && input.emailDesign !== undefined
      && JSON.stringify(requestedDesign ?? null) !== JSON.stringify(provenance.email_design ?? null)) {
      throw new WorkspaceError('The selected template design changed. Apply the saved template again before sending.', 409);
    }
    const sourceDesign = provenance?.email_design ?? requestedDesign;
    const fullSender = useSignature ? await getAgentEmailSender(db, session.user.id, { allowUnsavedProfile: true }) : null;
    const senderName = fullSender?.name ?? apiActorName(session.user);
    const designWithFields = useSignature && signatureDesignHasFields(sourceDesign)
      ? signatureDesignFields(sourceDesign, await getAgentSignatureFields(db, session.user.id)) : sourceDesign;
    const unsignedRows = designWithFields?.rows?.filter((row) => !row.signature);
    const design = designWithFields && !useSignature && designWithFields.rows
      ? (unsignedRows?.length ? { ...designWithFields, rows: unsignedRows } : { ...designWithFields, rows: undefined })
      : designWithFields;
    const signatureInDesign = useSignature && hasSignatureRow(design?.rows);
    const signature = fullSender?.signature ?? '';
    const bodyWithSignature = !useSignature || signatureInDesign || body.endsWith(signature) || body.includes(`-- \n${signature}`)
      ? body : `${body}\n\n-- \n${signature}`;
    const signed: OutboundEmail = {
      to, subject, body: bodyWithSignature,
      ...(bodyDocument ? { bodyDocument } : {}),
      ...(useSignature && !signatureInDesign && fullSender?.signatureDocument ? { signatureDocument: fullSender.signatureDocument } : {}),
      ...(useSignature && !signatureInDesign && fullSender?.signatureRows ? { signatureRows: fullSender.signatureRows } : {}),
      ...(design ? { emailDesign: design } : {}),
    };

    const requestKey = requestId.toLowerCase();
    const rfcMessageId = `<crm-private-${requestKey}@${connection.email.split('@')[1]}>`;
    const raw = Buffer.from(agentMime(signed, connection.email, senderName, rfcMessageId, reply)).toString('base64url');
    const contentHash = createHash('sha256').update(JSON.stringify({
      actor: session.user.id, connection: connection.id, mode: input.mode, preview,
      message: signed, salesTemplate: provenance,
    })).digest('hex');
    if (preview) {
      const existing = await db.rpc('lookup_private_gmail_send', {
        p_actor: session.user.id, p_connection: connection.id, p_request: requestKey,
        p_content_hash: contentHash, p_rfc_message_id: rfcMessageId,
      });
      if (existing.error) throw databaseError(existing.error);
      if (!isRecord(existing.data) || typeof existing.data.status !== 'string') {
        throw new WorkspaceError('The private email send status could not be checked. Do not retry with a new requestId.', 503);
      }
      if (existing.data.status === 'conflict') {
        throw new WorkspaceError('This requestId was already used with different content. Review the message and use a new requestId.', 409);
      }
      if (existing.data.status === 'uncertain') {
        throw new WorkspaceError('This send is in progress or acceptance is uncertain. Check Gmail Sent; do not resend with a new requestId.', 409);
      }
      if (existing.data.status === 'sent') {
        if (typeof existing.data.messageId !== 'string' || typeof existing.data.threadId !== 'string') {
          throw new WorkspaceError('The prior Gmail acceptance could not be confirmed. Do not resend.', 503);
        }
        return sendResult(requestKey, existing.data.messageId, existing.data.threadId, rfcMessageId);
      }
      if (existing.data.status !== 'missing') throw new WorkspaceError('The private email send status could not be checked.', 503);

      const messages = gmailMessages(await gmailRequest(db, connection.id, `/threads/${encodeURIComponent(threadId!)}?format=full`));
      const current = privateGmailReplyPreview(threadId!, messages, connection.email);
      if (!matchesPrivateGmailReplyPreview(input.replyPreview, current)) {
        throw new WorkspaceError('This conversation changed. Review the refreshed reply details before sending.', 409);
      }
      to = current.to;
      subject = current.subject;
      reply = { messageId: current.inReplyTo, references: current.references };
    }
    const claim = await db.rpc('claim_private_gmail_send', {
      p_actor: session.user.id, p_connection: connection.id, p_request: requestKey,
      p_content_hash: contentHash, p_rfc_message_id: rfcMessageId,
    });
    if (claim.error) throw databaseError(claim.error);
    if (!isRecord(claim.data) || typeof claim.data.status !== 'string') {
      throw new WorkspaceError('The private email send could not be claimed. No provider request was made.', 503);
    }
    if (claim.data.status === 'rate_limit') {
      throw new WorkspaceError('This mailbox reached its CRM limit of 50 messages in 24 hours. Wait for the limit to reset.', 429);
    }
    if (claim.data.status === 'conflict') {
      throw new WorkspaceError('This requestId was already used with different content. Review the message and use a new requestId.', 409);
    }
    if (claim.data.status === 'uncertain') {
      throw new WorkspaceError('This send is in progress or acceptance is uncertain. Check Gmail Sent; do not resend with a new requestId.', 409);
    }
    if (claim.data.status === 'sent') {
      if (typeof claim.data.messageId !== 'string' || typeof claim.data.threadId !== 'string') {
        throw new WorkspaceError('The prior Gmail acceptance could not be confirmed. Do not resend.', 503);
      }
      return sendResult(requestKey, claim.data.messageId, claim.data.threadId, rfcMessageId);
    }
    if (claim.data.status !== 'claimed') throw new WorkspaceError('The private email send could not be claimed. No provider request was made.', 503);

    let accepted: AcceptedMessage;
    try {
      accepted = providerMessage(await gmailRequest(db, connection.id, '/messages/send', {
        method: 'POST', body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }),
      }));
      if (threadId && accepted.threadId !== threadId) throw new Error('Gmail created a different thread');
    } catch {
      const marked = await db.rpc('mark_private_gmail_send_uncertain', {
        p_actor: session.user.id, p_connection: connection.id, p_request: requestKey,
      });
      if (marked.error || marked.data !== true) {
        console.error('[gmail/private-send-uncertain]', marked.error?.code ?? 'Attempt status was not updated');
      }
      throw new WorkspaceError('Gmail acceptance is uncertain. Check Gmail Sent and do not resend.', 503);
    }

    const saved = await db.rpc('finish_private_gmail_send', {
      p_actor: session.user.id, p_connection: connection.id, p_request: requestKey,
      p_message_id: accepted.id, p_thread_id: accepted.threadId,
    });
    if (saved.error || saved.data !== true) {
      throw new WorkspaceError('Gmail accepted the email, but its result could not be saved. Do not resend.', 503);
    }
    return sendResult(requestKey, accepted.id, accepted.threadId, rfcMessageId);
  } catch (error) {
    return workspaceApiError(error, 'gmail/private-send');
  }
}
