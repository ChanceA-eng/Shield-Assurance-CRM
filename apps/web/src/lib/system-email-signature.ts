import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailFormatting } from '@crm/shared';
import { resendConfiguration } from '@crm/shared/resend';
import { appendPersonalSignature } from './agency-signature';
import { getOutreachSender } from './marketing-profile';
import { agencySignatureFields, readSharedSignature, resolveAgencySignature, signatureRowsFields } from './shared-signature';
import { WorkspaceError } from './record-scope';
import { readAgencyTagFields } from './agency-information';

export async function getSystemSignatureFields(db: SupabaseClient) {
  return { ...agencySignatureFields(await getOutreachSender(db), resendConfiguration(process.env).replyTo ?? ''), ...await readAgencyTagFields(db) };
}

export async function getSystemEmailSender(db: SupabaseClient) {
  const shared = await readSharedSignature(db);
  if (!shared) throw new WorkspaceError('Ask an administrator to save an agency signature before sending.', 409);
  const sender = await getOutreachSender(db);
  const replyTo = resendConfiguration(process.env).replyTo ?? '';
  const extra = await readAgencyTagFields(db);
  const signature = resolveAgencySignature(shared, sender, replyTo, extra);
  if (!signature) throw new WorkspaceError('Add the agency name to the agency signature before sending.', 409);
  return { ...sender, signature, signatureRows: signatureRowsFields(shared.rows, { ...agencySignatureFields(sender, replyTo), ...extra }) };
}

export async function systemEmailSignature(db: SupabaseClient, body: string): Promise<{ body: string } & EmailFormatting> {
  const { signature, signatureRows } = await getSystemEmailSender(db);
  const alreadySigned = /\n-- ?\n\S/.test(body) || body.includes(signature);
  const signed = appendPersonalSignature(body, signature);
  if (alreadySigned) return { body: signed };
  return { body: signed, signatureRows };
}
