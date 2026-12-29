export const CARRIER_CATEGORIES = [
  ['carrier', 'Carrier'],
  ['mga', 'MGA / wholesaler'],
  ['rater', 'Comparative rater'],
  ['finance', 'Premium finance'],
  ['claims', 'Claims'],
  ['government', 'Government'],
  ['technology', 'Technology'],
  ['other', 'Other'],
] as const;

export type CarrierCategory = typeof CARRIER_CATEGORIES[number][0];

export interface CarrierProducerCode {
  member_id: string;
  state: string;
  line_of_business: string;
  code: string;
}

export interface CarrierPlatformDocument {
  id: string;
  file_name: string;
  content_type: string;
  file_size: number;
  created_at: string;
}

export interface CarrierPlatform {
  id: string;
  name: string;
  slug: string;
  category: CarrierCategory;
  portal_url: string;
  logo_url: string | null;
  description: string | null;
  lines_of_business: string[];
  states: string[];
  agency_code: string | null;
  support_name: string | null;
  support_email: string | null;
  support_phone: string | null;
  active: boolean;
  default_pinned: boolean;
  sort_order: number;
  pinned: boolean;
  producer_codes: CarrierProducerCode[];
  documents: CarrierPlatformDocument[];
}

export interface CarrierPortalResponse {
  manager: boolean;
  platforms: CarrierPlatform[];
  members: Array<{ user_id: string; name: string }>;
}

export function carrierInitials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'CP';
}

export function maskedCarrierCode(code: string): string {
  return `••••${code.slice(-4)}`;
}

export function carrierCategoryLabel(category: CarrierCategory): string {
  return CARRIER_CATEGORIES.find(([id]) => id === category)?.[1] ?? 'Other';
}
