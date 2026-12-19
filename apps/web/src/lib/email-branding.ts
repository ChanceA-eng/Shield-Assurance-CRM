import type { SupabaseClient } from '@supabase/supabase-js';
import { parseEmailDesign, type EmailDesign } from '@crm/shared';
import { WorkspaceError } from './record-scope';

export async function readEmailBranding(db: SupabaseClient, userId: string): Promise<EmailDesign | undefined> {
  const result = await db.from('email_brand_designs').select('design').eq('user_id', userId).maybeSingle();
  if (result.error) {
    console.error('[email-branding/read]', result.error.code);
    throw new WorkspaceError('Email branding could not be loaded. Retry.', 503);
  }
  return result.data?.design ? parseEmailDesign(result.data.design) : undefined;
}

export function applyEmailBranding(design: EmailDesign | undefined, brand: EmailDesign | undefined): EmailDesign | undefined {
  if (!brand) return design;
  if (!design) return brand;
  return {
    ...design,
    brand_name: design.brand_name || brand.brand_name,
    image_url: design.image_url || brand.image_url,
    image_alt: design.image_alt || brand.image_alt,
    ...(design.image_link_url || brand.image_link_url ? { image_link_url: design.image_link_url || brand.image_link_url } : {}),
  };
}
