import { beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_OUTREACH_SENDER, documentFromText, emailPlainText, renderEmailHtml, type EmailRow } from '@crm/shared';
import { systemEmailSignature } from './system-email-signature';
import { readSharedSignature } from './shared-signature';
import { getOutreachSender } from './marketing-profile';

vi.mock('./shared-signature', async (original) => ({ ...await original<typeof import('./shared-signature')>(), readSharedSignature: vi.fn() }));
vi.mock('./marketing-profile', () => ({ getOutreachSender: vi.fn() }));
vi.mock('./agency-information', () => ({ readAgencyTagFields: vi.fn(async () => ({})) }));
vi.mock('@crm/shared/resend', () => ({ resendConfiguration: () => ({ replyTo: 'support@example.invalid' }) }));

const row: EmailRow = { id: 'sig', background: '#ffffff', columns: [[
  { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' },
  { id: 'details', type: 'text', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left', document: documentFromText('{{agent_name}}: {{agent_email}}') },
]] };
const db = {} as SupabaseClient;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getOutreachSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, agency: 'Agency Team' });
});

it('uses the agency design and agency identity when no agent is assigned', async () => {
  vi.mocked(readSharedSignature).mockResolvedValue({ body: '{{agency_name}}', rows: [row], revision: 1 });
  const signed = await systemEmailSignature(db, 'Hello');
  expect(signed.body).toContain('Agency Team');
  expect(renderEmailHtml(signed.body, undefined, signed)).toContain('Agency Team: <a href="mailto:support@example.invalid"');
  expect(emailPlainText(signed.body, undefined, signed)).toContain('Agency Team: support@example.invalid');
  expect(JSON.stringify(row)).toContain('{{agent_name}}');
});

it('requires an agency signature instead of using a legacy system signature', async () => {
  vi.mocked(readSharedSignature).mockResolvedValue(null);
  await expect(systemEmailSignature(db, 'Hello')).rejects.toThrow('save an agency signature');
});
