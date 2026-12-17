import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';
import { isRecord } from './workspace-validation';
import type { SignatureFields } from './signature-fields';
import { AGENCY_INFORMATION_FIELDS, EMPTY_AGENCY_INFORMATION, type AgencyInformation } from './agency-information-fields';

export function parseAgencyInformation(value: unknown): AgencyInformation {
  if (!isRecord(value) || Object.keys(value).some((key) => !(key in EMPTY_AGENCY_INFORMATION))) {
    throw new WorkspaceError('Enter valid agency information.', 400);
  }
  const result = { ...EMPTY_AGENCY_INFORMATION };
  for (const [key, label, max] of AGENCY_INFORMATION_FIELDS) {
    if (typeof value[key] !== 'string' || value[key].length > max) throw new WorkspaceError(`${label} must be at most ${max} characters.`, 400);
    result[key] = value[key].trim();
  }
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) throw new WorkspaceError('Enter a valid agency email address.', 400);
  for (const line of result.websites.split('\n').map((item) => item.trim()).filter(Boolean)) {
    try {
      const url = new URL(line);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid URL');
    } catch { throw new WorkspaceError('Websites must be complete HTTPS addresses, one per line.', 400); }
  }
  return result;
}

export async function readAgencyInformation(db: SupabaseClient): Promise<{ details: AgencyInformation; revision: number }> {
  const { data, error } = await db.from('agency_information').select('address,email,naic,ein,license,phone,alternate_phone,websites,revision').eq('id', 1).maybeSingle();
  if (error) throw databaseError(error);
  if (!data) return { details: { ...EMPTY_AGENCY_INFORMATION }, revision: 0 };
  const { revision, ...details } = data;
  if (!Number.isInteger(revision) || revision < 1) throw new WorkspaceError('Agency information revision is invalid.', 500);
  return { details: parseAgencyInformation(details), revision };
}

export async function readAgencyTagFields(db: SupabaseClient): Promise<Partial<SignatureFields>> {
  const { data, error } = await db.from('agency_information').select('address,email,naic,license,phone,alternate_phone,websites').eq('id', 1).maybeSingle();
  if (error) throw databaseError(error);
  return {
    agency_address: data?.address ?? '', agency_email: data?.email ?? '', agency_naic: data?.naic ?? '',
    agency_license: data?.license ?? '', agency_phone: data?.phone ?? '', agency_alternate_phone: data?.alternate_phone ?? '',
    agency_website: typeof data?.websites === 'string' ? data.websites.split('\n').map((line: string) => line.trim()).find(Boolean) ?? '' : '',
    agency_websites: data?.websites ?? '',
  };
}
