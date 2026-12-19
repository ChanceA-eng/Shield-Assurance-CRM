import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailDesign, EmailFormatting, OutreachSender } from '@crm/shared';
import { agencyEnabled, agentSender } from './agency-membership';
import { getOutreachSender } from './marketing-profile';
import { WorkspaceError } from './record-scope';
import { signatureFormatting } from './email-formatting';
import { agentSignatureFields, defaultSignaturePreferences, readSharedSignature, signatureRowsFields } from './shared-signature';
import { replaceSignatureFields, signatureDocumentFields } from './signature-fields';
import { readAgencyTagFields } from './agency-information';
import { readEmailBranding } from './email-branding';

export interface SignatureOptions {
  allowUnsavedProfile?: boolean;
}
export type AgentEmailSender = OutreachSender & EmailFormatting & { emailBrand?: EmailDesign };

async function signatureContext(db: SupabaseClient, userId: string, options?: SignatureOptions) {
  const sender = agencyEnabled() ? await agentSender(db, userId) : await getOutreachSender(db);
  const result = await db.auth.admin.getUserById(userId);
  if (result.error || !result.data.user) {
    console.error('[gmail/sender-profile]', result.error?.code ?? 'user_not_found');
    throw new WorkspaceError('Your email signature could not be loaded. Retry before sending.', 503);
  }
  const fields = agentSignatureFields(defaultSignaturePreferences, sender, result.data.user);
  Object.assign(fields, await readAgencyTagFields(db));
  const accountName: unknown = result.data.user.user_metadata.full_name;
  let name = sender.name;
  if (typeof accountName === 'string' && accountName.trim()) {
    name = accountName.trim();
  } else if (result.data.user.email?.trim()) {
    name = result.data.user.email.trim();
  }
  fields.agent_name = name;
  return { sender: { ...sender, name }, user: result.data.user, fields };
}

export async function getAgentSignatureFields(db: SupabaseClient, userId: string, options?: SignatureOptions) {
  return (await signatureContext(db, userId, options)).fields;
}

export async function getAgentSignatureTemplate(db: SupabaseClient, userId: string, options?: SignatureOptions): Promise<{ signature: string } & EmailFormatting> {
  const { user } = await signatureContext(db, userId, options);
  const signature = typeof user.user_metadata.signature === 'string' ? user.user_metadata.signature.trim() : '';
  if (signature) return { signature, ...await signatureFormatting(db, userId) };
  const shared = await readSharedSignature(db);
  return shared ? { signature: shared.body, signatureRows: shared.rows } : { signature: '' };
}

export async function getAgentEmailSender(db: SupabaseClient, userId: string, options?: SignatureOptions): Promise<AgentEmailSender> {
  const { sender, user, fields } = await signatureContext(db, userId, options);
  const signature: unknown = user.user_metadata.signature;
  const personalText = typeof signature === 'string' ? signature.trim() : '';
  const shared = await readSharedSignature(db);
  const emailBrand = await readEmailBranding(db, userId);
  // An agent's own saved signature always wins; the agency signature fills in for agents who haven't written one.
  if (shared && !personalText) {
    const text = replaceSignatureFields(shared.body, fields).trim();
    if (!text) throw new WorkspaceError('Complete your signature details before sending.', 409);
    return { ...sender, signature: text, signatureRows: signatureRowsFields(shared.rows, fields), emailBrand };
  }
  if (!personalText) {
    if (options?.allowUnsavedProfile) return { ...sender, signature: '', emailBrand };
    throw new WorkspaceError('Save your signature in My Account or ask an administrator to save an agency signature before sending.', 409);
  }
  const personal = { ...sender, signature: replaceSignatureFields(personalText, fields) };
  if (personalText && !personal.signature.trim()) throw new WorkspaceError('Complete your signature details before sending.', 409);
  const formatting = await signatureFormatting(db, userId);
  return { ...personal,
    signatureDocument: formatting.signatureDocument ? signatureDocumentFields(formatting.signatureDocument, fields) : undefined,
    signatureRows: formatting.signatureRows ? signatureRowsFields(formatting.signatureRows, fields) : undefined,
    emailBrand };
}
