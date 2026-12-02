import { emailDocumentText, parseEmailRows, type EmailRow, type OutreachSender } from '@crm/shared';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';

export interface SharedSignature {
  body: string;
  rows: EmailRow[];
  revision: number;
}

export interface SignaturePreferences {
  use_personal: boolean;
  display_name: string;
  job_title: string;
}

export const defaultSignaturePreferences: SignaturePreferences = { use_personal: false, display_name: '', job_title: '' };
const allowedTags = new Set(['agent_name', 'agent_role', 'agency_name', 'agent_email', 'agent_phone']);

export function validateSharedSignature(body: unknown, value: unknown): { body: string; rows: EmailRow[] } {
  if (typeof body !== 'string' || !body.trim() || body.length > 2000) throw new WorkspaceError('Enter signature text under 2,000 characters.', 400);
  for (const match of body.matchAll(/\{\{\s*([^{}]+)\s*\}\}/g)) {
    if (!allowedTags.has(match[1]!.trim())) throw new WorkspaceError('Use only the available agent and agency tags in the signature.', 400);
  }
  const withoutTags = body.replace(/\{\{\s*(agent_name|agent_role|agency_name|agent_email|agent_phone)\s*\}\}/g, '');
  if (withoutTags.includes('{{') || withoutTags.includes('}}')) {
    throw new WorkspaceError('Check the signature tags.', 400);
  }
  let rows: EmailRow[] | undefined;
  try { rows = parseEmailRows(value); }
  catch (error) { throw new WorkspaceError(error instanceof Error ? error.message : 'Invalid signature layout.', 400); }
  if (!rows || rows.some((row) => row.signature || row.columns.some((column) => column.some((item) =>
    item.type === 'text' && item.document && /\{\{|\}\}/.test(emailDocumentText(item.document)))))) {
    throw new WorkspaceError('Place agent tags in the signature text, not in additional text items.', 400);
  }
  return { body: body.trim(), rows };
}

export async function readSharedSignature(db: SupabaseClient): Promise<SharedSignature | null> {
  const { data, error } = await db.from('agency_email_signature').select('body,rows,revision').eq('id', 1).maybeSingle();
  if (error) throw databaseError(error);
  if (!data) return null;
  const parsed = validateSharedSignature(data.body, data.rows);
  if (!Number.isInteger(data.revision) || data.revision < 1) throw new WorkspaceError('The agency signature revision is invalid.', 500);
  return { ...parsed, revision: data.revision };
}

export async function readSignaturePreferences(db: SupabaseClient, userId: string): Promise<SignaturePreferences> {
  const { data, error } = await db.from('email_signature_preferences').select('use_personal,display_name,job_title').eq('user_id', userId).maybeSingle();
  if (error) throw databaseError(error);
  return data ?? defaultSignaturePreferences;
}

const signatureTag = /\{\{\s*(agent_name|agent_role|agency_name|agent_email|agent_phone)\s*\}\}/g;

// Messages without an assigned agent are signed by the agency, so agent tags become the agency name or reply address and empty lines are dropped.
export function resolveAgencySignature(shared: SharedSignature, sender: OutreachSender, replyTo: string): string {
  const fields: Record<string, string> = {
    agent_name: sender.agency, agent_role: '', agency_name: sender.agency, agent_email: replyTo.trim(), agent_phone: '',
  };
  return shared.body.split('\n').map((line) => ({ line, tags: [...line.matchAll(signatureTag)] }))
    .map(({ line, tags }) => ({ text: line.replace(signatureTag, (_, field: string) => fields[field] ?? ''), tags: tags.length }))
    .filter(({ text, tags }) => text.trim() || !tags).map(({ text }) => text).join('\n').trim();
}

export function resolveSharedSignature(shared: SharedSignature, preferences: SignaturePreferences, sender: OutreachSender, user: User): string {
  const fields: Record<string, string> = {
    agent_name: preferences.display_name.trim() || sender.name,
    agent_role: preferences.job_title.trim() || sender.role,
    agency_name: sender.agency,
    agent_email: user.email ?? '',
    agent_phone: typeof user.user_metadata?.contact_phone === 'string' ? user.user_metadata.contact_phone : '',
  };
  return shared.body.replace(/\{\{\s*(agent_name|agent_role|agency_name|agent_email|agent_phone)\s*\}\}/g, (_, field: string) => fields[field] ?? '');
}
