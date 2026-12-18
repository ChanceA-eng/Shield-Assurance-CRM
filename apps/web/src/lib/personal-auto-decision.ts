import { createHash } from 'node:crypto';
import type { RecordTarget, WorkspaceAsset } from '@crm/shared';
import { personalAutoReview, quoteDocumentWarnings, type AutoReviewItem, type AutoReviewWarning } from './personal-auto-readiness';
import type { QuoteIntakeJob } from './quote-intake-result';

export interface AutoDecisionSnapshot {
  items: AutoReviewItem[];
  warnings: AutoReviewWarning[];
  documentReviewAvailable: boolean;
}

export function autoDecisionReview(
  target: RecordTarget, accountId: string | null, contact: { full_name: string | null; email: string | null; phone: string | null; address: string | null },
  assets: WorkspaceAsset[], jobs: QuoteIntakeJob[], today: string,
) {
  const relevantAssets = assets.filter((asset) => !asset.archived_at && (asset.asset_type === 'driver' || asset.asset_type === 'vehicle'))
    .sort((a, b) => a.id.localeCompare(b.id));
  const relevantJobs = jobs.filter((job) => target.type !== 'lead' || job.lead_id === target.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  const review = personalAutoReview(relevantAssets, today, contact);
  const warnings = [...review.warnings, ...quoteDocumentWarnings(relevantJobs, null)];
  if (!accountId) warnings.push({ id: 'no-linked-account', message: 'Link an account to review quote documents.', evidence: '' });
  const snapshot: AutoDecisionSnapshot = { items: review.items, warnings, documentReviewAvailable: Boolean(accountId) };
  const inputs = {
    target, accountId, contact,
    assets: relevantAssets.map(({ id, title, asset_type, metadata }) => ({ id, title, asset_type, metadata })),
    jobs: relevantJobs.map(({ id, lead_id, state, result, reviewed_sources, file }) => ({ id, lead_id, state, result, reviewed_sources, file })),
    snapshot,
  };
  return {
    fingerprint: createHash('sha256').update(JSON.stringify(inputs)).digest('hex'),
    snapshot,
    canMarkReady: snapshot.documentReviewAvailable && snapshot.items.every((item) => item.recorded) && !snapshot.warnings.length,
  };
}
