import type { WorkspaceAsset } from '@crm/shared';
import { isRecord } from './workspace-validation';
import { INTAKE_FIELDS, type IntakeField } from './policy-document-intake';
import type { QuoteIntakeJob } from './quote-intake-result';

export interface AutoReviewItem {
  label: string;
  recorded: boolean;
  evidence: string;
}

export interface AutoReviewWarning {
  id: string;
  message: string;
  evidence: string;
}

function details(asset: WorkspaceAsset): Record<string, unknown> {
  return isRecord(asset.metadata?.details) ? asset.metadata.details : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function personalAutoReview(assets: WorkspaceAsset[], today: string, contact: {
  full_name: string | null; email?: string | null; phone?: string | null; address?: string | null;
}): { items: AutoReviewItem[]; warnings: AutoReviewWarning[] } {
  const vehicles = assets.filter((asset) => asset.asset_type === 'vehicle' && !asset.archived_at);
  const drivers = assets.filter((asset) => asset.asset_type === 'driver' && !asset.archived_at);
  const items: AutoReviewItem[] = [
    { label: 'Applicant name', recorded: Boolean(text(contact.full_name)), evidence: 'Profile' },
    { label: 'Contact information', recorded: Boolean(text(contact.phone) || text(contact.email)), evidence: 'Profile' },
    { label: 'Address', recorded: Boolean(text(contact.address)), evidence: 'Profile' },
    { label: 'Vehicles', recorded: vehicles.length > 0, evidence: `${vehicles.length} vehicle(s)` },
    { label: 'Vehicle identification', recorded: vehicles.length > 0 && vehicles.every((asset) => Boolean(text(details(asset).vin))),
      evidence: `${vehicles.filter((asset) => !text(details(asset).vin)).length} missing VIN` },
    { label: 'Drivers', recorded: drivers.length > 0, evidence: `${drivers.length} driver(s)` },
    { label: 'Driver dates of birth', recorded: drivers.length > 0 && drivers.every((asset) => Boolean(text(details(asset).dob))),
      evidence: `${drivers.filter((asset) => !text(details(asset).dob)).length} missing date of birth` },
    { label: 'Driver license state', recorded: drivers.length > 0 && drivers.every((asset) => Boolean(text(details(asset).license_state))),
      evidence: `${drivers.filter((asset) => !text(details(asset).license_state)).length} missing license state` },
  ];
  const warnings: AutoReviewWarning[] = [];
  const vins = new Map<string, WorkspaceAsset[]>();
  for (const asset of vehicles) {
    const vin = text(details(asset).vin).toUpperCase();
    if (vin) vins.set(vin, [...(vins.get(vin) ?? []), asset]);
  }
  for (const matches of vins.values()) {
    if (matches.length > 1) warnings.push({ id: `vin:${matches.map((asset) => asset.id).sort().join(':')}`,
      message: 'Duplicate VINs', evidence: matches.map((asset) => asset.title).join(', ') });
  }
  for (const driver of drivers) {
    const value = details(driver);
    const status = text(value.license_status);
    if (['suspended', 'revoked', 'expired', 'not licensed'].includes(status.toLowerCase())) {
      warnings.push({ id: `license-status:${driver.id}`, message: `License status: ${status}`, evidence: driver.title });
    }
    const expiration = text(value.license_expires);
    if (/^\d{4}-\d{2}-\d{2}$/.test(expiration) && !Number.isNaN(Date.parse(`${expiration}T00:00:00Z`))
      && new Date(`${expiration}T00:00:00Z`).toISOString().slice(0, 10) === expiration && expiration < today) {
      warnings.push({ id: `license-date:${driver.id}`, message: `License expired ${expiration}`, evidence: driver.title });
    }
  }
  return { items, warnings };
}

export function quoteDocumentWarnings(jobs: QuoteIntakeJob[], leadId: string | null): AutoReviewWarning[] {
  return jobs.filter((job) => leadId === null || job.lead_id === leadId).flatMap((job) => {
    if (job.state === 'queued' || job.state === 'processing' || job.state === 'failed') {
      return [{ id: `${job.id}:state`, message: job.state === 'failed' ? 'Quote document processing failed.' : 'Quote document processing is incomplete.',
        evidence: job.file?.file_name ?? 'Quote document' }];
    }
    if (job.state === 'completed' && (!job.result || job.result.length === 0)) {
      return [{ id: `${job.id}:missing-result`, message: 'Quote document has no extracted results.', evidence: job.file?.file_name ?? 'Quote document' }];
    }
    return (job.result ?? []).flatMap((source, index) => {
      if (job.reviewed_sources?.includes(index)) return [];
      const sourceWarnings = (source.warnings ?? []).filter((warning) => warning !== 'Some extracted values conflict.')
        .map((warning, warningIndex) => ({ id: `${job.id}:${index}:warning:${warningIndex}`,
          message: warning, evidence: job.file?.file_name ?? source.source_name }));
      const conflicts = (Object.entries(source.fields) as Array<[IntakeField, NonNullable<typeof source.fields[IntakeField]>]>)
        .filter(([, field]) => field.state === 'conflict')
        .map(([field, candidate]) => ({
          id: `${job.id}:${index}:${field}`, message: `Conflicting ${field === 'premium' ? 'premium' : INTAKE_FIELDS[field].toLowerCase()}`,
          evidence: `${job.file?.file_name ?? source.source_name} - page(s) ${[...new Set(candidate.values.map((value) => value.page))].join(', ')}`,
        }));
      return [...sourceWarnings, ...conflicts];
    });
  });
}
