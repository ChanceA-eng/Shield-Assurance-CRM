import { describe, expect, it } from 'vitest';
import type { RecordTarget, WorkspaceAsset } from '@crm/shared';
import type { QuoteIntakeJob } from './quote-intake-result';
import { autoDecisionReview } from './personal-auto-decision';

const target: RecordTarget = { type: 'lead', id: 'lead' };
const contact = { full_name: 'Applicant', email: 'sample@example.invalid', phone: null, address: 'Example address' };
const asset = (id: string, asset_type: string, details: Record<string, string>): WorkspaceAsset =>
  ({ id, asset_type, title: id, client_id: 'account', lead_id: 'lead', metadata: { details }, value: null,
    archived_at: null, created_at: '', updated_at: '', created_by: null, updated_by: null });
const assets = [asset('car', 'vehicle', { vin: 'EXAMPLE' }), asset('driver', 'driver', { dob: '1990-01-01', license_state: 'AZ' })];
const job: QuoteIntakeJob = { id: 'job', client_id: 'account', lead_id: 'lead', file_id: 'file', state: 'failed',
  attempts: 1, result: null, error_code: null, created_at: '', updated_at: '', file: { file_name: 'quote.pdf' } };
const evaluate = (records = assets, documents: QuoteIntakeJob[] = [], account: string | null = 'account', today = '2026-12-11') =>
  autoDecisionReview(target, account, contact, records, documents, today);

describe('personal auto decision review', () => {
  it('requires recorded checklist details, document access and no unresolved warnings', () => {
    expect(evaluate().canMarkReady).toBe(true);
    expect(evaluate([assets[0]]).canMarkReady).toBe(false);
    expect(evaluate(assets, [job]).canMarkReady).toBe(false);
    expect(evaluate(assets, [], null).canMarkReady).toBe(false);
    expect(evaluate(assets, [{ ...job, lead_id: 'other' }]).canMarkReady).toBe(true);
  });
  it('detects changed facts and date-dependent warnings', () => {
    const first = evaluate();
    expect(evaluate([...assets].reverse()).fingerprint).toBe(first.fingerprint);
    expect(evaluate([assets[0], asset('driver', 'driver', { dob: '1991-01-01', license_state: 'AZ' })]).fingerprint).not.toBe(first.fingerprint);
    const expiring = [assets[0], asset('driver', 'driver', { dob: '1990-01-01', license_state: 'AZ', license_expires: '2026-12-11' })];
    expect(evaluate(expiring, [], 'account', '2026-12-11').fingerprint).not.toBe(evaluate(expiring, [], 'account', '2026-12-12').fingerprint);
  });
  it('flags duplicate VINs and adverse recorded license status', () => {
    const review = evaluate([...assets, asset('duplicate', 'vehicle', { vin: 'example' }),
      asset('other-driver', 'driver', { dob: '1980-01-01', license_state: 'AZ', license_status: 'Suspended' })]);
    expect(review.canMarkReady).toBe(false);
    expect(review.snapshot.warnings.map((warning) => warning.message)).toEqual(['Duplicate VINs', 'License status: Suspended']);
  });
});
