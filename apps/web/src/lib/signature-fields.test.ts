import { describe, expect, it } from 'vitest';
import { documentFromText, emailDocumentText } from '@crm/shared';
import { isSignatureFields, replaceSignatureFields, signatureDocumentFields, signatureFieldsMatch, signatureFieldsPresent, validateSignatureFields } from './signature-fields';

const fields = { agent_name: 'Agent', agent_role: '', agency_name: 'Agency', agent_email: '', agent_phone: '  ' };

describe('signature field fallbacks', () => {
  it('uses the saved value or fallback in plain and formatted text', () => {
    const text = '{{agent_name | Team}}\n{{agent_phone | Call the office}}';
    validateSignatureFields(text);
    expect(replaceSignatureFields(text, fields)).toBe('Agent\nCall the office');
    expect(emailDocumentText(signatureDocumentFields(documentFromText(text), fields))).toBe('Agent\nCall the office');
    expect(signatureFieldsPresent(text)).toBe(true);
  });

  it('keeps old tags compatible and rejects invalid fallback syntax', () => {
    expect(replaceSignatureFields('{{agency_name}} {{agent_role}}', fields)).toBe('Agency ');
    expect(() => validateSignatureFields('{{agent_phone | {bad}}}')).toThrow();
    expect(() => validateSignatureFields(`{{agent_phone | ${'x'.repeat(121)}}}`)).toThrow();
  });
  it('keeps old approved snapshots valid while detecting changes to newly approved fields', () => {
    const current = { ...fields, agency_phone: '555-0100' };
    expect(isSignatureFields(fields)).toBe(true);
    expect(signatureFieldsMatch(current, fields)).toBe(true);
    expect(signatureFieldsMatch(current, { ...fields, agency_phone: '555-0101' })).toBe(false);
    expect(replaceSignatureFields('{{agency_phone | Office}}', current)).toBe('555-0100');
    expect(replaceSignatureFields('{{agency_phone | Office}}', fields)).toBe('Office');
  });
});
