export const CARRIER_CATEGORIES = [
  ['carrier', 'Carrier'],
  ['mga', 'MGA / wholesaler'],
  ['rater', 'Comparative rater'],
  ['finance', 'Premium finance'],
  ['claims', 'Claims'],
  ['government', 'Government'],
  ['technology', 'Technology'],
  ['internal', 'Agency tool'],
  ['other', 'Other'],
] as const;

export type CarrierCategory = typeof CARRIER_CATEGORIES[number][0];
export type CarrierAudience = 'staff' | 'managers';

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
  aliases: string[];
  audience: CarrierAudience;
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
  viewer_id: string;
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

/** The agency website admin opens through the CRM sign-in handoff instead of a plain link. */
export function isWebsiteAdminPortal(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ['www.shield-assurance.com', 'shield-assurance.com'].includes(parsed.hostname)
      && /^\/admin(?:\/|$)/.test(parsed.pathname);
  } catch { return false; }
}

export function splitCarrierLauncherPlatforms<T extends Pick<CarrierPlatform, 'category'>>(
  platforms: readonly T[],
): { carrierPortals: T[]; agencyTools: T[] } {
  return {
    carrierPortals: platforms.filter((platform) => platform.category !== 'internal'),
    agencyTools: platforms.filter((platform) => platform.category === 'internal'),
  };
}

export function visibleCarrierPlatforms<T extends { active: boolean; audience: CarrierAudience }>(
  platforms: readonly T[], manager: boolean,
): T[] {
  return platforms.filter((platform) => manager || platform.active && platform.audience === 'staff');
}

const MATCH_NOISE = new Set(['insurance', 'ins', 'company', 'companies', 'co', 'group', 'inc', 'corp', 'corporation', 'llc', 'the', 'of', 'and']);

export function carrierMatchKey(name: string): string {
  const words = name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const kept = words.filter((word) => !MATCH_NOISE.has(word));
  return (kept.length ? kept : words).join(' ');
}

// Two configured platforms answering to the same name is ambiguous, so no link is offered rather than the wrong one.
export function matchCarrierPlatform<T extends Pick<CarrierPlatform, 'name' | 'aliases' | 'active'>>(
  carrier: string | null | undefined, platforms: readonly T[],
): T | null {
  const key = carrier ? carrierMatchKey(carrier) : '';
  if (!key) return null;
  const matches = platforms.filter((platform) => platform.active
    && [platform.name, ...platform.aliases].some((label) => carrierMatchKey(label) === key));
  return matches.length === 1 ? matches[0] : null;
}

export function carrierCodeFor(
  platform: Pick<CarrierPlatform, 'agency_code' | 'producer_codes'>, viewerId: string,
  context: { state?: string | null; line?: string | null } = {},
): string | null {
  const state = context.state?.trim().toUpperCase() ?? '';
  const line = context.line?.trim().toLowerCase() ?? '';
  let best: { code: string; score: number } | null = null;
  for (const entry of platform.producer_codes) {
    if (entry.member_id !== viewerId || !entry.code) continue;
    const codeState = entry.state.trim().toUpperCase();
    const codeLine = entry.line_of_business.trim().toLowerCase();
    if (codeState && state && codeState !== state || codeLine && line && codeLine !== line) continue;
    const score = (codeState ? (state ? 3 : 0) : 1) + (codeLine ? (line ? 2 : 0) : 1);
    if (!best || score > best.score) best = { code: entry.code, score };
  }
  return best?.code ?? platform.agency_code ?? null;
}
