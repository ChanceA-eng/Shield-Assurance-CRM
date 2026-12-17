import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailFormatting } from '@crm/shared';
import { resendConfiguration } from '@crm/shared/resend';
import { appendAgencySignature, appendPersonalSignature } from './agency-signature';
import { getOutreachSender } from './marketing-profile';
import { agencySignatureFields, readSharedSignature, resolveAgencySignature, signatureRowsFields } from './shared-signature';
import { WorkspaceError } from './record-scope';

export async function getSystemSignatureFields(db: SupabaseClient) {
  return agencySignatureFields(await getOutreachSender(db), resendConfiguration(process.env).replyTo ?? '');
}

export async function systemEmailSignature(db: SupabaseClient, body: string): Promise<{ body: string } & EmailFormatting> {
  const shared = await readSharedSignature(db);
  if (!shared) return { body: appendAgencySignature(body, 'system') };
  const sender = await getOutreachSender(db);
  const replyTo = resendConfiguration(process.env).replyTo ?? '';
  const signature = resolveAgencySignature(shared, sender, replyTo);
  if (!signature) throw new WorkspaceError('Add the agency name to the agency signature before sending.', 409);
  const alreadySigned = /\n-- ?\n\S/.test(body) || body.includes(signature);
  const signed = appendPersonalSignature(body, signature, { designed: !alreadySigned });
  if (alreadySigned) return { body: signed };
  return { body: signed,
    signatureRows: signatureRowsFields(shared.rows, agencySignatureFields(sender, replyTo)) };
}
