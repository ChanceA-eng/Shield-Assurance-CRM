import { parseEmailRows, type EmailRow, type OutreachSender } from '@crm/shared';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';
import { replaceSignatureFields, signatureRowsFields, validateSignatureDocumentFields, validateSignatureFields, type SignatureFields } from './signature-fields';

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
export function validateSharedSignature(body: unknown, value: unknown): { body: string; rows: EmailRow[] } {
  if (typeof body !== 'string' || !body.trim() || body.length > 2000) throw new WorkspaceError('Enter signature text under 2,000 characters.', 400);
  let rows: EmailRow[] | undefined;
  try {
    validateSignatureFields(body);
    rows = parseEmailRows(value, { allowMissingBody: true });
    rows?.forEach((row) => row.columns.forEach((column) => column.forEach((block) => {
      if (block.document) validateSignatureDocumentFields(block.document);
    })));
  }
  catch (error) { throw new WorkspaceError(error instanceof Error ? error.message : 'Invalid signature layout.', 400); }
  if (!rows || rows.some((row) => row.signature)) throw new WorkspaceError('Choose a valid signature layout.', 400);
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

export function agencySignatureFields(sender: OutreachSender, replyTo: string): SignatureFields {
  return { agent_name: sender.agency, agent_role: '', agency_name: sender.agency, agent_email: replyTo.trim(), agent_phone: '' };
}
export function agentSignatureFields(preferences: SignaturePreferences, sender: OutreachSender, user: User): SignatureFields {
  return {
    agent_name: preferences.display_name.trim() || sender.name,
    agent_role: preferences.job_title.trim() || sender.role,
    agency_name: sender.agency,
    agent_email: user.email ?? '',
    agent_phone: typeof user.user_metadata?.contact_phone === 'string' ? user.user_metadata.contact_phone : '',
  };
}
export { signatureRowsFields };

// Messages without an assigned agent are signed by the agency, so agent tags become the agency name or reply address and empty lines are dropped.
export function resolveAgencySignature(shared: SharedSignature, sender: OutreachSender, replyTo: string): string {
  const fields = agencySignatureFields(sender, replyTo);
  return shared.body.split('\n').map((line) => ({ line, tags: [...line.matchAll(signatureTag)] }))
    .map(({ line, tags }) => ({ text: replaceSignatureFields(line, fields), tags: tags.length }))
    .filter(({ text, tags }) => text.trim() || !tags).map(({ text }) => text).join('\n').trim();
}

export function resolveSharedSignature(shared: SharedSignature, preferences: SignaturePreferences, sender: OutreachSender, user: User): string {
  return replaceSignatureFields(shared.body, agentSignatureFields(preferences, sender, user));
}
