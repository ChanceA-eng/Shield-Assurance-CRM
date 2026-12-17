import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailFormatting, OutreachSender } from '@crm/shared';
import { agencyEnabled, agentSender, activeAgencyMember } from './agency-membership';
import { getOutreachSender } from './marketing-profile';
import { WorkspaceError } from './record-scope';
import { signatureFormatting } from './email-formatting';
import { agentSignatureFields, defaultSignaturePreferences, readSharedSignature, signatureRowsFields } from './shared-signature';
import { replaceSignatureFields, signatureDocumentFields } from './signature-fields';

export interface SignatureOptions {
  // Previews and the signature editor work before a sender profile is saved; sending never does.
  allowUnsavedProfile?: boolean;
}

async function signatureContext(db: SupabaseClient, userId: string, options?: SignatureOptions) {
  const sender = agencyEnabled() && !options?.allowUnsavedProfile ? await agentSender(db, userId)
    : agencyEnabled() ? await agentSenderOrAgency(db, userId) : await getOutreachSender(db);
  const result = await db.auth.admin.getUserById(userId);
  if (result.error || !result.data.user) {
    console.error('[gmail/sender-profile]', result.error?.code ?? 'user_not_found');
    throw new WorkspaceError('Your email signature could not be loaded. Retry before sending.', 503);
  }
  const fields = agentSignatureFields(defaultSignaturePreferences, sender, result.data.user);
  const accountName: unknown = result.data.user.user_metadata.full_name;
  if (typeof accountName === 'string' && accountName.trim()) fields.agent_name = accountName.trim();
  return { sender, user: result.data.user, fields };
}

async function agentSenderOrAgency(db: SupabaseClient, userId: string): Promise<OutreachSender> {
  const member = await activeAgencyMember(db, userId);
  return member.sender_profile ? agentSender(db, userId) : getOutreachSender(db);
}

export async function getAgentSignatureFields(db: SupabaseClient, userId: string, options?: SignatureOptions) {
  return (await signatureContext(db, userId, options)).fields;
}

export async function getAgentSignatureTemplate(db: SupabaseClient, userId: string, options?: SignatureOptions): Promise<{ signature: string } & EmailFormatting> {
  const { sender, user } = await signatureContext(db, userId, options);
  const signature = typeof user.user_metadata.signature === 'string' ? user.user_metadata.signature.trim() : '';
  if (signature) return { signature, ...await signatureFormatting(db, userId) };
  const shared = await readSharedSignature(db);
  return shared ? { signature: shared.body, signatureRows: shared.rows } : { signature: sender.signature };
}

export async function getAgentEmailSender(db: SupabaseClient, userId: string, options?: SignatureOptions): Promise<OutreachSender & EmailFormatting> {
  const { sender, user, fields } = await signatureContext(db, userId, options);
  const signature: unknown = user.user_metadata.signature;
  const personalText = typeof signature === 'string' ? signature.trim() : '';
  const shared = await readSharedSignature(db);
  // An agent's own saved signature always wins; the agency signature fills in for agents who haven't written one.
  if (shared && !personalText) {
    const text = replaceSignatureFields(shared.body, fields).trim();
    if (!text) throw new WorkspaceError('Complete your signature details before sending.', 409);
    return { ...sender, signature: text, signatureRows: signatureRowsFields(shared.rows, fields) };
  }
  const personal = personalText
    ? { ...sender, signature: replaceSignatureFields(personalText, fields) }
    : sender;
  if (personalText && !personal.signature.trim()) throw new WorkspaceError('Complete your signature details before sending.', 409);
  const formatting = await signatureFormatting(db, userId);
  return { ...personal,
    signatureDocument: formatting.signatureDocument ? signatureDocumentFields(formatting.signatureDocument, fields) : undefined,
    signatureRows: formatting.signatureRows ? signatureRowsFields(formatting.signatureRows, fields) : undefined };
}
