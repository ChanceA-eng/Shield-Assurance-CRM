import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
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
        coverage: { coverages: [{ name: 'Employers liability', scope: 'All states', limit: '$1,000,000', deductible: 'None' }] },
      }],
      assets: [{ title: 'Driver 1', type: 'driver', details: { name: 'Synthetic Driver' } }],
      documents: [{ name: 'loss-runs.pdf', size: 2048 }],
      missing: ['Loss runs for prior term'],
    });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF')).toBe(true);
    expect(text.length).toBeGreaterThan(1000);
    expect(text).not.toContain('No core readiness gaps');
  });

  it('paginates long auto schedules without losing page structure', async () => {
    const bytes = await renderUnderwritingSummary({
      generatedAt: '2026-12-30T18:00:00.000Z',
      generatedBy: 'QA Agent',
      account: { name: 'Fleet Account', type: 'commercial', phone: '5205550100', email: 'fleet@example.invalid',
        address: '1 Test Way, Tucson, AZ 85701', source: 'Referral', intakeDetails: null },
      policies: [{ carrier: 'Example', line: 'Commercial Auto', policyNumber: 'F-1', status: 'quoted',
        effective: '2026-01-01', expiration: '2027-01-01', premium: 50000, coverage: null }],
      assets: Array.from({ length: 24 }, (_, index) => ({
        title: `Truck ${index + 1}`, type: 'vehicle',
        details: { year: '2024', make: 'Truck', model: String(index + 1), vin: `VIN${index + 1}`, address: '1 Test Way, Tucson, AZ 85701', use: 'Service', ownership: 'Owned' },
      })),
      documents: [], missing: ['Loss runs'],
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});

