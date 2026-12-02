import { describe, expect, it } from 'vitest';
import { DEFAULT_OUTREACH_SENDER, documentFromText, type EmailRow } from '@crm/shared';
import type { User } from '@supabase/supabase-js';
import { defaultSignaturePreferences, resolveAgencySignature, resolveSharedSignature, validateSharedSignature } from './shared-signature';

const row: EmailRow = { id: 'row', background: '#ffffff', columns: [[{
  id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left',
}]] };
const user: User = { id: 'agent', aud: 'authenticated', app_metadata: {}, user_metadata: { contact_phone: '555-0101' },
  email: 'agent@example.test', created_at: '2026-01-01' };

describe('shared agency signature', () => {
  it('resolves agent details without changing the saved design', () => {
    const shared = { ...validateSharedSignature('{{agent_name}}\n{{agent_role}}\n{{agent_email}}', [row]), revision: 1 };
    const sender = { ...DEFAULT_OUTREACH_SENDER, name: 'Taylor', role: 'Agent' };
    expect(resolveSharedSignature(shared, { ...defaultSignaturePreferences, display_name: 'Jordan', job_title: 'Advisor' }, sender, user))
      .toBe('Jordan\nAdvisor\nagent@example.test');
    expect(resolveSharedSignature(shared, defaultSignaturePreferences, sender, user)).toBe('Taylor\nAgent\nagent@example.test');
    expect(shared.body).toContain('{{agent_name}}');
  });
  it('signs unassigned messages as the agency without agent details', () => {
    const shared = { ...validateSharedSignature('{{agent_name}}\n{{agent_role}}\n{{agency_name}}\n{{agent_phone}}\n{{agent_email}}', [row]), revision: 1 };
    const sender = { ...DEFAULT_OUTREACH_SENDER, name: 'Taylor', role: 'Agent', agency: 'Shield Assurance Team' };
    expect(resolveAgencySignature(shared, sender, 'support@example.test')).toBe('Shield Assurance Team\nShield Assurance Team\nsupport@example.test');
  });
  it('rejects invalid or misplaced tags', () => {
    expect(() => validateSharedSignature('{{contact_name}}', [row])).toThrow('available agent');
    expect(() => validateSharedSignature('{{agent_name', [row])).toThrow('tags');
    expect(() => validateSharedSignature('{{agent_name}}', [{ ...row, columns: [[...row.columns[0]!, {
      ...row.columns[0]![0]!, id: 'text', type: 'text', document: documentFromText('{{agent_name}}'),
    }]] }])).toThrow('signature text');
  });
});
