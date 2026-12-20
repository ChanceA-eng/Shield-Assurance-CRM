import { describe, expect, it } from 'vitest';
import { parseEmailCampaignInput } from './email-campaigns';

const leadId = '11111111-1111-4111-8111-111111111111';
const valid = {
  name: 'June follow-up', status: 'draft', provider: 'gmail', classification: 'marketing',
  sender_accounts: ['Agent@Example.test'], daily_limit: 10, send_at: null, timezone: 'America/Phoenix',
  tracking_enabled: true, audience: [{ leadId, name: 'Taylor', email: 'taylor@example.test' }],
  description: 'Follow-up campaign', enabled: false, trigger_definition: { type: 'manual', value: '' },
  targeting_rules: [], actions: [], stop_conditions: { reply: true, unsubscribe: true, stage_change: true, appointment: true },
  enrolled_count: 0, last_evaluated_at: null,
  template_snapshot: null, message_drafts: [{ leadId, subject: 'Hello', body: 'Review complete.', citedSignals: ['CRM lead: Taylor'] }],
  preheader: 'A quick review', acknowledged: false,
};

describe('email campaign drafts', () => {
  it('normalizes provider setup without blocking a draft', () => {
    expect(parseEmailCampaignInput(valid)).toMatchObject({
      name: 'June follow-up', provider: 'gmail', classification: 'marketing',
      sender_accounts: ['agent@example.test'], acknowledged: false,
    });
    expect(parseEmailCampaignInput({ ...valid, sender_accounts: [], acknowledged: false })).toMatchObject({ sender_accounts: [] });
  });
  it('validates provider, classification, audience and previews', () => {
    expect(() => parseEmailCampaignInput({ ...valid, provider: 'smtp' })).toThrow('provider');
    expect(() => parseEmailCampaignInput({ ...valid, provider: 'instantly' })).toThrow('provider');
    expect(() => parseEmailCampaignInput({ ...valid, classification: 'other' })).toThrow('Classify');
    expect(() => parseEmailCampaignInput({ ...valid, audience: [{ ...valid.audience[0], leadId: 'bad' }] })).toThrow('audience');
    expect(() => parseEmailCampaignInput({ ...valid, message_drafts: [{}] })).toThrow('previews');
  });
  it('accepts account recipients and rejects mixed or empty targets', () => {
    const clientId = '22222222-2222-4222-8222-222222222222';
    const account = { clientId, name: 'Shield Account', email: 'account@example.test' };
    expect(parseEmailCampaignInput({ ...valid, audience: [account], message_drafts: [] }).audience).toEqual([account]);
    expect(() => parseEmailCampaignInput({ ...valid, audience: [{ ...account, leadId }] })).toThrow('audience');
    expect(() => parseEmailCampaignInput({ ...valid, audience: [{ name: 'Nobody', email: 'nobody@example.test' }] })).toThrow('audience');
  });
});
