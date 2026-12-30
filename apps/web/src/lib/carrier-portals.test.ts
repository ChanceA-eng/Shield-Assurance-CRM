import { describe, expect, it } from 'vitest';
import {
  carrierCategoryLabel, carrierCodeFor, carrierInitials, maskedCarrierCode, matchCarrierPlatform,
  splitCarrierLauncherPlatforms, visibleCarrierPlatforms,
} from './carrier-portals';

describe('carrier record matching', () => {
  const platforms = [
    { name: 'BHHC', aliases: ['Berkshire Hathaway Homestate Companies'], active: true },
    { name: 'Travelers', aliases: [], active: true },
    { name: 'Retired Mutual', aliases: [], active: false },
  ];

  it('matches a policy carrier by name or alias, ignoring corporate suffixes and punctuation', () => {
    expect(matchCarrierPlatform('Berkshire Hathaway Homestate', platforms)?.name).toBe('BHHC');
    expect(matchCarrierPlatform('  travelers insurance co. ', platforms)?.name).toBe('Travelers');
    expect(matchCarrierPlatform('Travelers Casualty', platforms)).toBeNull();
    expect(matchCarrierPlatform('Retired Mutual', platforms)).toBeNull();
    expect(matchCarrierPlatform('', platforms)).toBeNull();
  });

  it('offers no link when two platforms answer to the same carrier name', () => {
    const duplicated = [...platforms, { name: 'Travelers Group', aliases: [], active: true }];
    expect(matchCarrierPlatform('Travelers', duplicated)).toBeNull();
  });
});

describe('carrier code selection', () => {
  const platform = {
    agency_code: 'AGENCY-1',
    producer_codes: [
      { member_id: 'other', state: '', line_of_business: '', code: 'OTHER-9' },
      { member_id: 'me', state: '', line_of_business: '', code: 'ME-GENERAL' },
      { member_id: 'me', state: 'AZ', line_of_business: '', code: 'ME-AZ' },
      { member_id: 'me', state: 'AZ', line_of_business: 'Auto', code: 'ME-AZ-AUTO' },
    ],
  };

  it('never returns another producer code and falls back to the agency code', () => {
    expect(carrierCodeFor(platform, 'nobody')).toBe('AGENCY-1');
    expect(carrierCodeFor({ agency_code: null, producer_codes: platform.producer_codes }, 'nobody')).toBeNull();
  });

  it('prefers the most specific code that fits the record and skips codes for another state or line', () => {
    expect(carrierCodeFor(platform, 'me')).toBe('ME-GENERAL');
    expect(carrierCodeFor(platform, 'me', { state: 'az', line: 'auto' })).toBe('ME-AZ-AUTO');
    expect(carrierCodeFor(platform, 'me', { state: 'AZ', line: 'Home' })).toBe('ME-AZ');
    expect(carrierCodeFor(platform, 'me', { state: 'CA', line: 'Auto' })).toBe('ME-GENERAL');
  });
});

describe('carrier platform visibility', () => {
  it('hides inactive and manager-only platforms from staff', () => {
    const rows = [
      { id: 'a', active: true, audience: 'staff' as const },
      { id: 'b', active: true, audience: 'managers' as const },
      { id: 'c', active: false, audience: 'staff' as const },
    ];
    expect(visibleCarrierPlatforms(rows, false).map((row) => row.id)).toEqual(['a']);
    expect(visibleCarrierPlatforms(rows, true).map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('separates agency tools from carrier portals without duplicating them', () => {
    const grouped = splitCarrierLauncherPlatforms([
      { id: 'carrier', category: 'carrier' as const },
      { id: 'website', category: 'internal' as const },
      { id: 'rater', category: 'rater' as const },
    ]);
    expect(grouped.carrierPortals.map((row) => row.id)).toEqual(['carrier', 'rater']);
    expect(grouped.agencyTools.map((row) => row.id)).toEqual(['website']);
  });
});

describe('carrier portal presentation', () => {
  it('creates compact initials without trusting logo artwork', () => {
    expect(carrierInitials('Travelers')).toBe('T');
    expect(carrierInitials('The Hartford Insurance')).toBe('TH');
    expect(carrierInitials('  ')).toBe('CP');
  });

  it('masks codes while keeping enough context to identify them', () => {
    expect(maskedCarrierCode('AZ-1045')).toBe('••••1045');
    expect(maskedCarrierCode('12')).toBe('••••12');
  });

  it('provides readable labels for platform categories', () => {
    expect(carrierCategoryLabel('rater')).toBe('Comparative rater');
    expect(carrierCategoryLabel('carrier')).toBe('Carrier');
  });
});
