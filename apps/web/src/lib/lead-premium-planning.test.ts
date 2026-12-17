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
  it('does not silently invent coverage for unknown or unsupported profiles', () => {
    expect(estimateLeadPlanningPremium({})).toMatchObject({ status: 'unavailable', reason: 'missing_coverage' });
    expect(estimateLeadPlanningPremium({ line_of_business: 'Personal' })).toMatchObject({ status: 'unavailable', reason: 'missing_coverage' });
    expect(estimateLeadPlanningPremium({ line_of_business: 'Pet insurance' })).toMatchObject({ status: 'unavailable', reason: 'unsupported_coverage' });
    expect(estimateLeadPlanningPremium({ form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['toString'] } } } }))
      .toMatchObject({ status: 'unavailable', reason: 'unsupported_coverage' });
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
      .toMatchObject({ status: 'unavailable', reason: 'invalid_birth_date' });
    expect(estimateLeadPlanningPremium(profile('1920-01-01'), new Date('2026-07-01T00:00:00Z')))
      .toMatchObject({ status: 'unavailable', reason: 'unsupported_age' });
  });
});
