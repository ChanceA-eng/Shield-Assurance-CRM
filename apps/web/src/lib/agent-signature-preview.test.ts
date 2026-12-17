import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_OUTREACH_SENDER } from '@crm/shared';
import { getAgentEmailSender, getAgentSignatureFields } from './agent-email-sender';

const member = { sender_profile: null as unknown, active: true };
vi.mock('./agency-membership', () => ({
  agencyEnabled: () => true,
  activeAgencyMember: vi.fn(async () => member),
  agentSender: vi.fn(async () => member.sender_profile ?? DEFAULT_OUTREACH_SENDER),
}));
vi.mock('./marketing-profile', () => ({ getOutreachSender: vi.fn(async () => DEFAULT_OUTREACH_SENDER) }));
vi.mock('./agency-information', () => ({ readAgencyTagFields: vi.fn(async () => ({})) }));
vi.mock('./shared-signature', async (original) => ({
  ...await original<typeof import('./shared-signature')>(),
  readSharedSignature: vi.fn(async () => null),
}));
vi.mock('./email-formatting', () => ({ signatureFormatting: vi.fn(async () => ({})) }));

const db = { auth: { admin: { getUserById: vi.fn(async () => ({ error: null, data: { user: {
  id: 'user', email: 'agent@example.invalid', user_metadata: { full_name: 'Agent Name' },
} } })) } } } as unknown as SupabaseClient;

beforeEach(() => { member.sender_profile = null; });

describe('signature preview before a sender profile is saved', () => {
  it('shows signature fields from the agency sender and the account name', async () => {
    expect(await getAgentSignatureFields(db, 'user', { allowUnsavedProfile: true })).toMatchObject({
      agent_name: 'Agent Name', agent_email: 'agent@example.invalid', agency_name: DEFAULT_OUTREACH_SENDER.agency,
    });
  });
  it('requires a signature, not a sender profile, before sending', async () => {
    await expect(getAgentEmailSender(db, 'user')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('signature') });
    await expect(getAgentSignatureFields(db, 'user')).resolves.toMatchObject({ agent_name: 'Agent Name' });
  });
});
