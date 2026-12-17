import { describe, expect, it } from 'vitest';
import { leadOpportunities, type OpportunityLead } from './lead-opportunities';
import { retentionOpportunities, type RetentionAccount, type RetentionPolicy } from './retention-opportunities';
import { sharedOpportunityMatches } from './shared-opportunity-matches';

const now = new Date('2026-07-01T12:00:00Z');
const account: RetentionAccount = { id: 'account', full_name: 'Example', account_type: 'commercial' };
const lead: OpportunityLead = { id: 'lead', full_name: 'Example', account_id: account.id, primary_coverage: 'General liability',
  line_of_business: 'commercial', form_payload: { agent_intake: { kind: 'commercial', answers: { coverages: ['gl'] } } } };
const policies: RetentionPolicy[] = [{ id: 'policy', client_id: account.id, line_of_business: 'General liability',
  status: 'active', effective_date: '2026-01-01', expiration_date: '2026-12-31', renewal_date: null }];
const accountAssets = [{ id: 'vehicle', client_id: account.id, asset_type: 'vehicle' }];
const leadAssets = [{ id: 'vehicle', lead_id: lead.id, client_id: account.id, asset_type: 'vehicle' }];

describe('shared opportunity matching', () => {
  it('matches the same linked vehicle and current coverage recommendation', () => {
    const matches = sharedOpportunityMatches([lead], leadOpportunities([lead], leadAssets, now), leadAssets,
      retentionOpportunities([account], policies, now, accountAssets), accountAssets);
    expect(matches).toEqual([expect.objectContaining({ leadId: lead.id, accountId: account.id,
      leadType: 'commercial_auto', accountType: 'commercial_auto' })]);
  });
  it('does not equate different or unidentified assets', () => {
    const different = [{ ...leadAssets[0], id: 'other' }];
    const opportunities = retentionOpportunities([account], policies, now, accountAssets);
    expect(sharedOpportunityMatches([lead], leadOpportunities([lead], different, now), different, opportunities, accountAssets)).toEqual([]);
    expect(sharedOpportunityMatches([lead], leadOpportunities([lead], leadAssets, now), leadAssets, opportunities,
      [{ ...accountAssets[0], id: undefined }])).toEqual([]);
  });
  it('does not match another account or a recommendation that no longer exists', () => {
    const opportunities = retentionOpportunities([account], policies, now, accountAssets);
    expect(sharedOpportunityMatches([{ ...lead, account_id: 'other' }], leadOpportunities([lead], leadAssets, now),
      leadAssets, opportunities, accountAssets)).toEqual([]);
    expect(sharedOpportunityMatches([lead], leadOpportunities([lead], leadAssets, now), leadAssets,
      retentionOpportunities([account], [...policies, { ...policies[0], id: 'auto', line_of_business: 'Commercial auto' }], now, accountAssets),
      accountAssets)).toEqual([]);
  });
  it('shares an explicit single requested line, but not a combined request', () => {
    const withRequest = (coverages: string[]): OpportunityLead => ({ ...lead,
      form_payload: { agent_intake: { kind: 'commercial', answers: { coverages } } } });
    const opportunities = retentionOpportunities([account], policies, now, accountAssets);
    const one = withRequest(['commercial_auto']);
    const both = withRequest(['commercial_auto', 'cyber']);
    expect(sharedOpportunityMatches([one], leadOpportunities([one], leadAssets, now), leadAssets, opportunities, accountAssets))
      .toEqual([expect.objectContaining({ leadType: 'requested_coverage', accountType: 'commercial_auto' })]);
    expect(sharedOpportunityMatches([both], leadOpportunities([both], leadAssets, now), leadAssets, opportunities, accountAssets)
      .some((match) => match.leadType === 'requested_coverage')).toBe(false);
  });
  it('only treats a recorded primary home as equivalent to a home review', () => {
    const personalAccount = { ...account, account_type: 'personal' };
    const personalLead: OpportunityLead = { ...lead, line_of_business: 'personal', primary_coverage: 'Auto',
      form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['auto'] } } } };
    const autoPolicy = [{ ...policies[0], line_of_business: 'Personal auto' }];
    const property = [{ id: 'house', client_id: account.id, asset_type: 'property', details: { use: 'Primary home' } }];
    const leadProperty = [{ ...property[0], lead_id: lead.id }];
    const matches = () => sharedOpportunityMatches([personalLead], leadOpportunities([personalLead], leadProperty, now),
      leadProperty, retentionOpportunities([personalAccount], autoPolicy, now, property), property);
    expect(matches()).toEqual([expect.objectContaining({ leadType: 'property', accountType: 'auto_home' })]);
    property[0].details.use = 'Rental';
    expect(matches()).toEqual([]);
  });
});
