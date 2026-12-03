import { describe, expect, it } from 'vitest';
import { DEFAULT_OUTREACH_SENDER, documentFromText, emailRowsHtml, emailRowsText, type EmailRow } from '@crm/shared';
import type { User } from '@supabase/supabase-js';
import { agencySignatureFields, defaultSignaturePreferences, resolveAgencySignature, resolveSharedSignature, signatureRowsFields, validateSharedSignature } from './shared-signature';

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
  it('resolves structured tags safely for agency HTML and plain text without mutating the saved layout', () => {
    const shared = validateSharedSignature('{{agency_name}}', [{ ...row, columns: [[...row.columns[0]!, {
      ...row.columns[0]![0]!, id: 'extra', type: 'text',
      document: documentFromText('{{agent_name}} <{{agent_email}}>'),
    }]] }]);
    const sender = { ...DEFAULT_OUTREACH_SENDER, agency: 'Agency & Team' };
    const resolved = signatureRowsFields(shared.rows, agencySignatureFields(sender, 'support@example.test'));
    expect(emailRowsHtml(resolved, 'Agency')).toContain('Agency &amp; Team &lt;support@example.test&gt;');
    expect(emailRowsText(resolved, 'Agency')).toContain('Agency & Team <support@example.test>');
    expect(JSON.stringify(shared.rows)).toContain('{{agent_name}}');
  });
  it('allows tags in formatted text and rejects invalid or split tags', () => {
    expect(() => validateSharedSignature('{{contact_name}}', [row])).toThrow('available signature');
    expect(() => validateSharedSignature('{{agent_name', [row])).toThrow('tags');
    expect(validateSharedSignature('{{agent_name}}', [{ ...row, columns: [[...row.columns[0]!, {
      ...row.columns[0]![0]!, id: 'text', type: 'text', document: documentFromText('{{agent_name}}'),
    }]] }]).rows[0]!.columns[0]![1]!.document).toEqual(documentFromText('{{agent_name}}'));
    expect(() => validateSharedSignature('Hi', [{ ...row, columns: [[...row.columns[0]!, {
      ...row.columns[0]![0]!, id: 'text', type: 'text', document: { type: 'doc', content: [{ type: 'paragraph',
        content: [{ type: 'text', text: '{{agent_' }, { type: 'text', text: 'name}}', marks: [{ type: 'bold' }] }] }] },
    }]] }])).toThrow('splitting a tag');
  });
  it('accepts a text-only agency signature after the original message block is deleted', () => {
    const text = { ...row.columns[0]![0]!, id: 'text', type: 'text' as const, document: documentFromText('{{agency_name}}') };
    expect(validateSharedSignature('{{agency_name}}', [{ ...row, columns: [[text]] }]).rows[0]!.columns[0]![0]!.type).toBe('text');
  });
});
