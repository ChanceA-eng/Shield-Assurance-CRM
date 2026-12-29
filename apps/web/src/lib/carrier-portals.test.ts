import { describe, expect, it } from 'vitest';
import { carrierCategoryLabel, carrierInitials, maskedCarrierCode } from './carrier-portals';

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
