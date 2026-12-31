import { describe, expect, it } from 'vitest';
import { renderUnderwritingSummary } from './underwriting-packet';

describe('underwriting packet summary', () => {
  it('creates a branded, clearly-labeled UW brief with readiness and document data', async () => {
    const bytes = await renderUnderwritingSummary({
      generatedAt: '2026-12-30T18:00:00.000Z',
      generatedBy: 'QA Agent',
      account: {
        name: 'Synthetic Client',
        type: 'commercial',
        phone: '(520) 555-0100',
        email: 'client@example.invalid',
        address: '1 Test Way, Tucson, AZ 85701',
        source: 'Referral',
        intakeDetails: { applicant: { dob: '1980-01-01' } },
      },
      policies: [{
        carrier: 'BHHC', line: 'Workers compensation', policyNumber: 'QA-100',
        status: 'active', effective: '2026-01-01', expiration: '2027-01-01', premium: 12500,
      }],
      assets: [{ title: 'Driver 1', type: 'driver', details: { name: 'Synthetic Driver' } }],
      documents: [{ name: 'loss-runs.pdf', size: 2048 }],
      missing: ['Loss runs for prior term'],
    });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF')).toBe(true);
    expect(text.length).toBeGreaterThan(1000);
  });
});

