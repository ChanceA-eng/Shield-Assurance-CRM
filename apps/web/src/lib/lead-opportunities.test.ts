import { describe, expect, it } from 'vitest';
import { applyLeadDecisions, leadOpportunities, type OpportunityLead, type LeadOpportunityDecision } from './lead-opportunities';

const now = new Date('2026-07-01T18:00:00Z');
const lead = (id: string, kind: string, answers: object): OpportunityLead => ({
  id, full_name: id, account_id: null, primary_coverage: null, line_of_business: kind,
  form_payload: { agent_intake: { kind, captured_at: '2026-06-30T18:00:00Z', answers } },
});

describe('lead opportunities', () => {
  it('uses the lead’s requested coverage and recorded household assets without asserting gaps', () => {
    const [item] = leadOpportunities([lead('personal', 'personal', { coverages: ['home'], current: { expiration: '2026-07-20' } })],
      [{ lead_id: 'personal', asset_type: 'vehicle' }, { lead_id: 'personal', asset_type: 'vehicle' }], now);
    expect(item.priority.reason).toBe('Renewal in 19 days');
    expect(item.suggestions).toEqual([
      expect.objectContaining({ evidence: 'Recorded interest: Homeowners. Intake: 2026-06-30.' }),
      expect.objectContaining({ title: 'Review auto coverage', evidence: '2 vehicles are recorded on the lead.' }),
    ]);
  });
  it('combines commercial exposure while avoiding duplicates for explicitly requested coverage', () => {
    const [item] = leadOpportunities([lead('business', 'commercial', { coverages: ['gl', 'commercial_auto'], business: { employees: '3' } })],
      [{ lead_id: 'business', asset_type: 'vehicle' }, { lead_id: 'business', asset_type: 'equipment' }], now);
    expect(item.suggestions.map((entry) => entry.title)).toEqual([
      'Review requested coverage', 'Review equipment coverage', 'Review workers’ compensation',
    ]);
  });
  it('does not infer unrequested coverage from an incomplete or invalid coverage list', () => {
    const [item] = leadOpportunities([{ ...lead('unknown', 'personal', { coverages: ['other'] }), primary_coverage: 'Auto' }],
      [{ lead_id: 'unknown', asset_type: 'vehicle' }], now);
    expect(item.suggestions.map((entry) => entry.title)).toEqual(['Review requested coverage', 'Confirm coverage details']);
    expect(item.suggestions[1].evidence).toContain('1 vehicle');
    expect(item.suggestions[1].next_step).toContain('Confirm');
  });
  it('uses recorded exposures for discovery without inventing coverage or ownership', () => {
    const [item] = leadOpportunities([lead('unknown', 'commercial', { business: { employees: '3' } })],
      [{ id: 'vehicle', lead_id: 'unknown', asset_type: 'vehicle' },
        { id: 'property', lead_id: 'unknown', asset_type: 'property', source: 'account' }], now);
    expect(item.suggestions).toMatchObject([{ type: 'missing_coverage',
      evidence: 'Recorded on the lead or linked account: 1 vehicle, 1 property. 3 employees are recorded in the intake (2026-06-30). Requested coverage needs confirmation.' }]);
    expect(item.suggestions[0].next_step).toContain('Confirm the requested and existing coverage');
    expect(item.priority.reason).toBe('Recorded exposure to review');
    expect(applyLeadDecisions([item], [], false)[0].priority.reason).toBe('Recorded exposure to review');
  });
  it('reopens exposure discovery only when relevant recorded evidence changes', () => {
    const record = lead('unknown', 'personal', {});
    const vehicle = { id: 'vehicle-1', lead_id: 'unknown', asset_type: 'vehicle' };
    const [item] = leadOpportunities([record], [vehicle], now);
    const decision: LeadOpportunityDecision = { lead_id: record.id, suggestion_type: 'missing_coverage',
      evidence_key: item.suggestions[0].evidence_key, disposition: 'reviewed', notes: '', revision: 1 };
    const [unchanged] = leadOpportunities([record], [vehicle, { id: 'note', lead_id: 'unknown', asset_type: 'note' }], now);
    expect(applyLeadDecisions([unchanged], [decision], false)).toEqual([]);
    const [changed] = leadOpportunities([record], [{ ...vehicle, id: 'vehicle-2' }], now);
    expect(applyLeadDecisions([changed], [decision], false)[0].suggestions[0])
      .toMatchObject({ type: 'missing_coverage', decision: null, decision_revision: 1 });
  });
  it('recalculates priority when exposure discovery is reviewed', () => {
    const record = { ...lead('unknown', 'personal', {}), primary_coverage: 'Home' };
    const [item] = leadOpportunities([record], [{ id: 'vehicle', lead_id: 'unknown', asset_type: 'vehicle' }], now);
    const discovery = item.suggestions.find((entry) => entry.type === 'missing_coverage');
    if (!discovery) throw new Error('Expected exposure discovery');
    const decision: LeadOpportunityDecision = { lead_id: record.id, suggestion_type: discovery.type,
      evidence_key: discovery.evidence_key, disposition: 'reviewed', notes: '', revision: 1 };
    const [remaining] = applyLeadDecisions([item], [decision], false);
    expect(remaining.suggestions.map((entry) => entry.type)).toEqual(['requested_coverage']);
    expect(remaining.priority.reason).toBe('Coverage review');
  });
  it('does not treat stale intake dates as a current renewal and ignores assets from other leads', () => {
    const stale = lead('stale', 'personal', { coverages: ['home'], current: { expiration: '2026-07-20' } });
    stale.form_payload = { agent_intake: { kind: 'personal', captured_at: '2025-01-01T00:00:00Z',
      answers: { coverages: ['home'], current: { expiration: '2026-07-20' } } } };
    const [item] = leadOpportunities([stale], [{ lead_id: 'other', asset_type: 'vehicle' }], now);
    expect(item.priority.reason).toBe('Coverage review');
    expect(item.suggestions).toHaveLength(1);
  });
  it('surfaces a missing coverage profile without inventing a recommendation', () => {
    const [item] = leadOpportunities([lead('empty', 'personal', {})], [], now);
    expect(item.priority.reason).toBe('Needs discovery');
    expect(item.suggestions).toMatchObject([{ title: 'Complete coverage details' }]);
  });
  it('suppresses reviewed evidence, preserves unrelated decisions, and reopens when a relevant asset changes', () => {
    const record = lead('personal', 'personal', { coverages: ['home'] });
    const asset = { id: 'vehicle-1', lead_id: 'personal', asset_type: 'vehicle' };
    const [item] = leadOpportunities([record], [asset], now);
    const review = item.suggestions.find((entry) => entry.type === 'personal_auto');
    if (!review) throw new Error('Expected auto review');
    const decision: LeadOpportunityDecision = { lead_id: 'personal', suggestion_type: review.type, evidence_key: review.evidence_key,
      disposition: 'outside_coverage', notes: '', revision: 1 };
    const [closed] = applyLeadDecisions([item], [decision], false);
    expect(closed.suggestions.map((entry) => entry.type)).toEqual(['requested_coverage']);
    expect(closed.priority.reason).toBe('Coverage review');
    const [withUnrelated] = leadOpportunities([record], [asset, { id: 'driver', lead_id: 'personal', asset_type: 'driver' }], now);
    expect(applyLeadDecisions([withUnrelated], [decision], false)[0].suggestions.some((entry) => entry.type === 'personal_auto')).toBe(false);
    const [changed] = leadOpportunities([record], [{ ...asset, id: 'vehicle-2' }], now);
    expect(applyLeadDecisions([changed], [decision], false)[0].suggestions.find((entry) => entry.type === 'personal_auto'))
      .toMatchObject({ decision: null, decision_revision: 1 });
    expect(applyLeadDecisions([item], [decision], true)[0].suggestions.find((entry) => entry.type === 'personal_auto')?.decision)
      .toMatchObject({ disposition: 'outside_coverage' });
    const invalidated = { ...decision, invalidated_by_merge_at: '2026-07-01T18:00:00Z' };
    expect(applyLeadDecisions([item], [invalidated], false)[0].suggestions.find((entry) => entry.type === 'personal_auto'))
      .toMatchObject({ decision: null, decision_revision: 1 });
  });
});
