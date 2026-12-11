import { gmailAddresses, gmailHeader, type GmailMessage } from './gmail-sync';
import { WorkspaceError } from './record-scope';

export interface PrivateGmailReplyPreview {
  threadId: string;
  to: string;
  subject: string;
  inReplyTo: string;
  references: string;
}

const messageIdPattern = /^<[^<>\s@]+@[^<>\s@]+>$/;
const referencePattern = /^(?:<[^<>\s@]+@[^<>\s@]+>\s*)*$/;

function singleMailboxAddress(value: string): string | null {
  const header = value.trim();
  const bare = privateGmailAddress(header);
  if (bare) return bare;
  const match = /^(?:"(?:[^"\\]|\\.)*"|[^,<>\r\n]+)?\s*<([^<>]+)>$/u.exec(header);
  if (!match || gmailAddresses(header).length !== 1) return null;
  return privateGmailAddress(match[1]);
}

export function privateGmailReplyPreview(
  threadId: string,
  messages: GmailMessage[],
  mailbox: string,
): PrivateGmailReplyPreview {
  if (!messages.length || messages.length > 100 || messages.some((message) => message.threadId !== threadId)) {
    throw new WorkspaceError('This Gmail conversation cannot be used for a reply.', 422);
  }
  const latest = messages.reduce((current, message) =>
    Number(message.internalDate) >= Number(current.internalDate) ? message : current);
  const from = gmailHeader(latest, 'From');
  if (/[\r\n]/.test(from)) throw new WorkspaceError('The latest message has an invalid sender.', 422);
  const sender = singleMailboxAddress(from);
  if (!sender) {
    throw new WorkspaceError('The latest message has an invalid sender.', 422);
  }

  let to: string[];
  if (sender === mailbox.toLowerCase()) {
    to = [...new Set(['To', 'Cc'].flatMap((field) => {
      const value = gmailHeader(latest, field);
      if (/[\r\n]/.test(value)) throw new WorkspaceError('The latest message has invalid recipients.', 422);
      return gmailAddresses(value);
    }).filter((address) => address !== mailbox.toLowerCase()))];
  } else {
    const replyToHeaders = (latest.payload.headers ?? []).filter((header) => header.name.toLowerCase() === 'reply-to');
    if (replyToHeaders.length > 1 || (replyToHeaders.length === 1 && typeof replyToHeaders[0]?.value !== 'string')) {
      throw new WorkspaceError('The latest message has an ambiguous Reply-To address. Review it in Gmail before replying.', 422);
    }
    if (replyToHeaders.length === 1) {
      const replyTo = replyToHeaders[0]!.value;
      const address = !/[\r\n]/.test(replyTo) ? singleMailboxAddress(replyTo) : null;
      if (!address) {
        throw new WorkspaceError('The latest message has an invalid or ambiguous Reply-To address. Review it in Gmail before replying.', 422);
      }
      to = [address];
    } else {
      to = [sender];
    }
  }
  if (to.length !== 1 || privateGmailAddress(to[0]) !== to[0]) {
    throw new WorkspaceError('A single reply recipient could not be determined. Compose a new email instead.', 422);
  }
  if (to[0] === mailbox.toLowerCase()) {
    throw new WorkspaceError('The reply address points to your own Gmail mailbox. Review it in Gmail before replying.', 422);
  }

  const rawSubject = gmailHeader(latest, 'Subject');
  const rawMessageId = gmailHeader(latest, 'Message-ID').trim();
  const rawReferences = gmailHeader(latest, 'References').trim().replace(/\s+/g, ' ');
  if (/[\r\n]/.test(rawSubject) || rawSubject.length > 900
    || !messageIdPattern.test(rawMessageId) || !referencePattern.test(rawReferences)) {
    throw new WorkspaceError('The latest message is missing valid reply metadata.', 422);
  }
  const subject = rawSubject.replace(/^(?:\s*re\s*:\s*)+/i, '').trim();
  return {
    threadId,
    to: to[0]!,
    subject: subject ? `Re: ${subject}` : '',
    inReplyTo: rawMessageId,
    references: rawReferences,
  };
}

export function matchesPrivateGmailReplyPreview(value: unknown, expected: PrivateGmailReplyPreview): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  const keys = ['threadId', 'to', 'subject', 'inReplyTo', 'references'];
  return Object.keys(preview).length === keys.length
    && keys.every((key) => preview[key] === expected[key as keyof PrivateGmailReplyPreview]);
}

export function privateGmailAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  if (address.length > 254 || address.includes('..')) return null;
  const parts = address.split('@');
  if (parts.length !== 2) return null;
  const [local, domain] = parts as [string, string];
  if (local.length > 64 || !/^[a-z\d.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
    || local.startsWith('.') || local.endsWith('.')) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some((label) => label.length > 63
    || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label))) return null;
  return address;
}
