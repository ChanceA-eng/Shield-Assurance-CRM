import { describe, expect, it } from 'vitest';
import { estimateLeadPlanningPremium } from './lead-premium-planning';

describe('lead planning estimates', () => {
  it('uses the lead’s state and recorded vehicles without requiring coverage details', () => {
    const lead = { state: 'AZ', form_payload: { agent_intake: { kind: 'personal', answers: {
      coverages: ['auto'], vehicles: [{ make: 'Example' }, { make: 'Example two' }],
    } } } };
    expect(estimateLeadPlanningPremium(lead)).toMatchObject({ status: 'ready', annual_premium: 2942.48, coverages: ['auto'] });
    expect(estimateLeadPlanningPremium({ ...lead, state: 'CA' })).toMatchObject({ annual_premium: 2863.26 });
  });
  it('uses a published industry benchmark for construction and a general benchmark otherwise', () => {
    expect(estimateLeadPlanningPremium({ industry: 'Roofing contractor', line_of_business: 'Commercial' }))
      .toMatchObject({ status: 'ready', annual_premium: 1069, coverages: ['gl'] });
    expect(estimateLeadPlanningPremium({ line_of_business: 'General liability' }))
      .toMatchObject({ status: 'ready', annual_premium: 538 });
  });
  it('uses commercial revenue and employees to estimate an inferred program, not one small-business policy', () => {
    const business = { line_of_business: 'Commercial', industry: 'Plumbing', est_employees: '1 - 10', est_revenue: 'up to $10 million' };
    const estimate = estimateLeadPlanningPremium(business);
    const smaller = estimateLeadPlanningPremium({ ...business, est_employees: '1', est_revenue: 'Under $1M' });
    const home = estimateLeadPlanningPremium({ state: 'AZ', line_of_business: 'Home' });
    expect(estimate).toMatchObject({ status: 'ready', coverages: ['gl', 'wc'], inferred: true });
    expect(smaller.status).toBe('ready');
    expect(home.status).toBe('ready');
    if (estimate.status !== 'ready' || smaller.status !== 'ready' || home.status !== 'ready') throw new Error('Expected estimates');
    expect(estimate.annual_premium).toBeGreaterThan(smaller.annual_premium);
    expect(smaller.annual_premium).toBeGreaterThan(home.annual_premium);
    expect(estimate.annual_premium).toBeGreaterThan(10000);
  });
  it('uses imported exposures and recorded payroll and vehicles without adding unrequested lines', () => {
    const imported = { line_of_business: 'Commercial', form_payload: { profile: {
      company: { industry: 'Plumbing', employees: '1 - 9', sales_range: 'Under $1M' }, dot: { units: '2' },
    } } };
    expect(estimateLeadPlanningPremium(imported)).toMatchObject({
      status: 'ready', inferred: true, coverages: ['gl', 'wc', 'commercial_auto'],
      annual_premium: 18900.33,
    });
    const selected = { ...imported, form_payload: { ...imported.form_payload, agent_intake: { kind: 'commercial',
      answers: { coverages: ['wc'], business: { employees: '2', annual_payroll: '100,000', business_type: 'Plumbing' } } } } };
    expect(estimateLeadPlanningPremium(selected)).toMatchObject({ coverages: ['wc'], annual_premium: 3000, inferred: false });
  });
  it('does not turn invalid, reversed or zero exposure values into inferred coverage', () => {
    const base = { line_of_business: 'Commercial', industry: 'Consulting' };
    const baseline = estimateLeadPlanningPremium(base);
    expect(estimateLeadPlanningPremium({ ...base, est_employees: '-5', est_revenue: '10M - 1M' })).toEqual(baseline);
    expect(estimateLeadPlanningPremium({ ...base, est_employees: '0', est_revenue: 'unknown' })).toEqual(baseline);
    expect(estimateLeadPlanningPremium({ ...base, est_employees: '10', est_revenue: '$2M' }))
      .toMatchObject({ status: 'ready', coverages: ['gl', 'wc'] });
  });
  it('distinguishes commercial trucks from ordinary business autos', () => {
    expect(estimateLeadPlanningPremium({ industry: 'For-hire trucking', line_of_business: 'Commercial auto' }))
      .toMatchObject({ status: 'ready', annual_premium: 11112 });
    expect(estimateLeadPlanningPremium({ industry: 'Consulting', line_of_business: 'Commercial auto' }))
      .toMatchObject({ status: 'ready', annual_premium: 3312 });
  });
  it('estimates selected coverage without counting duplicates or bundled BOP coverage twice', () => {
    const intake = (coverages: string[]) => ({ form_payload: { agent_intake: { kind: 'commercial', answers: { coverages } } } });
    expect(estimateLeadPlanningPremium(intake(['gl', 'gl', 'cyber'])))
      .toMatchObject({ status: 'ready', annual_premium: 2086 });
    expect(estimateLeadPlanningPremium(intake(['bop', 'gl']))).toMatchObject({ status: 'ready', annual_premium: 990, coverages: ['bop'] });
  });
  it('provides a reviewable baseline when coverage is unknown or unsupported', () => {
    expect(estimateLeadPlanningPremium({})).toMatchObject({ status: 'ready', annual_premium: 2083.82, issue: 'missing_coverage', coverages: ['baseline'] });
    expect(estimateLeadPlanningPremium({ line_of_business: 'Personal' })).toMatchObject({ status: 'ready', issue: 'missing_coverage' });
    expect(estimateLeadPlanningPremium({ line_of_business: 'Pet insurance' })).toMatchObject({ status: 'ready', issue: 'unsupported_coverage' });
    expect(estimateLeadPlanningPremium({ form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['toString'] } } } }))
      .toMatchObject({ status: 'ready', issue: 'unsupported_coverage' });
    expect(estimateLeadPlanningPremium({ form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['auto', 'unknown'] } } } }))
      .toMatchObject({ status: 'ready', issue: 'unsupported_coverage', coverages: ['auto', 'baseline'] });
  });
  it('uses website interests and vehicle details rather than ignoring submitted data', () => {
    expect(estimateLeadPlanningPremium({ state: 'AZ', line_of_business: 'Personal', bundles: ['Home', 'Auto'] }))
      .toMatchObject({ annual_premium: 3619.24, inferred: false, coverages: ['home', 'auto'] });
    expect(estimateLeadPlanningPremium({ state: 'AZ', line_of_business: 'Personal',
      form_payload: { metadata: { assets: { auto: { make: 'Example' } } } } }))
      .toMatchObject({ annual_premium: 1471.24, inferred: true, coverages: ['auto'] });
    expect(estimateLeadPlanningPremium({ business: 'Example', line_of_business: 'General Request' }))
      .toMatchObject({ annual_premium: 538, inferred: true, coverages: ['gl'] });
  });
  it('uses the website review form and guide even when lead columns are empty', () => {
    expect(estimateLeadPlanningPremium({ state: 'AZ', form_payload: { lead_context: { personalReview: {
      coverage: 'both', make: 'Example',
    } } } })).toMatchObject({ status: 'ready', annual_premium: 3619.24, coverages: ['home', 'auto'] });
    expect(estimateLeadPlanningPremium({ state: 'AZ', line_of_business: 'Home', form_payload: { lead_context: { personalReview: {
      coverage: 'both',
    } } } })).toMatchObject({ status: 'ready', annual_premium: 3619.24, coverages: ['home', 'auto'] });
    expect(estimateLeadPlanningPremium({ state: 'AZ', line_of_business: 'Personal', business: 'Stale business field',
      form_payload: { lead_context: { personalReview: { coverage: 'Auto & Home' } } } }))
      .toMatchObject({ status: 'ready', annual_premium: 3619.24, coverages: ['home', 'auto'] });
    expect(estimateLeadPlanningPremium({ state: 'AZ', form_payload: { insurance_line: 'property',
      metadata: { guide: { label: 'home', category: 'home' } } } }))
      .toMatchObject({ status: 'ready', annual_premium: 2148, coverages: ['home'] });
    expect(estimateLeadPlanningPremium({ form_payload: { insurance_line: 'commercial', metadata: { businessReview: {
      industry: 'Plumbing', employeeCount: '1 - 9',
    } } } })).toMatchObject({ status: 'ready', coverages: ['gl', 'wc'] });
  });
  it('uses published recreational vehicle and boat benchmarks for broad planning', () => {
    expect(estimateLeadPlanningPremium({ state: 'AZ', primary_coverage: 'RV / boat' }))
      .toMatchObject({ annual_premium: 616.86, coverages: ['rv_boat'] });
    expect(estimateLeadPlanningPremium({ state: 'FL', primary_coverage: 'Boat' }))
      .toMatchObject({ annual_premium: 662.51, coverages: ['boat'] });
    expect(estimateLeadPlanningPremium({ state: 'AZ', form_payload: { agent_intake: {
      kind: 'personal', answers: { coverages: ['rv_boat'] },
    } } })).toMatchObject({ annual_premium: 616.86 });
  });
  it('uses the recorded age for a broad term-life benchmark without requiring health details', () => {
    const profile = (dob: string) => ({ form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['life'], dob } } } });
    expect(estimateLeadPlanningPremium(profile('1976-01-01'), new Date('2026-07-01T00:00:00Z')))
      .toMatchObject({ status: 'ready', annual_premium: 723 });
    expect(estimateLeadPlanningPremium(profile('1996-01-01'), new Date('2026-07-01T00:00:00Z')))
      .toMatchObject({ status: 'ready', annual_premium: 198 });
    expect(estimateLeadPlanningPremium(profile('2026-02-30'), new Date('2026-07-01T00:00:00Z')))
      .toMatchObject({ status: 'ready', annual_premium: 300, issue: 'invalid_birth_date' });
    expect(estimateLeadPlanningPremium(profile('1920-01-01'), new Date('2026-07-01T00:00:00Z')))
      .toMatchObject({ status: 'ready', annual_premium: 300, issue: 'unsupported_age' });
  });
});
