import { describe, expect, it } from 'vitest';
import { activeNavigationHref, navigationCategories } from '../config/navigation';

describe('release navigation', () => {
  it('has no duplicate or placeholder destinations', () => {
    const hrefs = navigationCategories.flatMap((category) => category.sections
      ? category.sections.flatMap((section) => section.items.map((item) => item.href)) : [category.href]);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).not.toContain('/billing');
    expect(hrefs).not.toContain('/commissions/statements');
    expect(hrefs).not.toContain('/carriers');
    expect(hrefs).not.toContain('/workday');
    expect(hrefs.filter((href) => href === '/tasks')).toHaveLength(1);
  });

  it('selects exactly the appropriate pipeline view and nested destination', () => {
    expect(navigationCategories.find((category) => category.id === 'leads')?.label).toBe('Opportunities');
    expect(navigationCategories.find((category) => category.id === 'opportunities')?.label).toBe('Retention');
    expect(navigationCategories.find((category) => category.id === 'leads')?.icon).toBe('DollarSign');
    expect(navigationCategories.find((category) => category.id === 'opportunities')?.icon).toBe('Magnet');
    expect(navigationCategories.findIndex((category) => category.id === 'opportunities'))
      .toBe(navigationCategories.findIndex((category) => category.id === 'communication') + 1);
    expect(activeNavigationHref('/opportunities', '')).toBe('/opportunities');
    expect(activeNavigationHref('/leads', 'view=queue')).toBe('/leads?view=queue');
    expect(activeNavigationHref('/leads', 'view=list&lead=test')).toBe('/leads');
    expect(activeNavigationHref('/leads/import', '')).toBe('/leads/import');
    expect(activeNavigationHref('/clients/example', '')).toBe('/clients');
    expect(activeNavigationHref('/reports/leads', '')).toBe('/reports');
    expect(activeNavigationHref('/leadsmith', '')).toBeUndefined();
  });
});
