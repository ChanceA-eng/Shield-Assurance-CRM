'use client';

import AgentSenderBadge from '../../components/crm/AgentSenderBadge';
import { useEmailDocument } from '../../hooks/useEmailDocument';
import LeadResearchFacts from '../../components/crm/LeadResearchFacts';
import InfoHint from '../../components/ui/InfoHint';
import { useUnsavedChanges, useWorkspaceNavigation } from '../../context/WorkspaceNavigationContext';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Landmark, Mail, Phone, Send, Sparkles, X } from 'lucide-react';
import type { FmcsaCandidate, FmcsaRecord, OshaRecord } from '../../lib/enrichment';
import { leadHasCommercialContext } from '../../lib/lead-commercial-context';
import { isActiveLeadStatus, LEAD_STATUS_LABELS, type LeadStatus } from '../../lib/lead-pipeline';
import { useStaffAccess } from '../../context/StaffWorkspaceContext';
import RecordAssetsPanel from '../../components/crm/RecordAssetsPanel';
import QuoteOptionsPanel from '../../components/crm/QuoteOptionsPanel';
import UnderwritingPacketExport from '../../components/crm/UnderwritingPacketExport';
import LeadDocuments from '../../components/crm/LeadDocuments';
import RecordWorkPanel from '../../components/crm/RecordWorkPanel';
import LeadAccountLink from '../../components/crm/LeadAccountLink';
import { INTAKE_QUEUE_CHANGED } from '../../components/layout/NewLeadBanner';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { MESSAGES_READ_EVENT } from '../../context/NotificationContext';
import { unreadInboundIds } from '../../lib/conversations';
import { markMessagesRead, messageStatusLabel, readErrorMessage } from '../../lib/message-read';
import EmailOpenStatus from '../../components/crm/EmailOpenStatus';
import { useEmailReceipts } from '../../lib/use-email-receipts';
import { receiptForMessage } from '../../lib/message-receipts';
import { watchConversationUpdates } from '../../lib/conversation-updates';
import LeadScheduleSend from '../../components/crm/LeadScheduleSend';
import { readIntakeSections } from '../../lib/agent-lead-intake';
import { OUTREACH_TEMPLATES, isOutreachTemplate, readRenewalEvidence, renewalEvidenceLabel } from '@crm/shared';
import SalesTemplatePicker, { type SelectedSalesTemplate } from '../../components/crm/SalesTemplatePicker';
import SalesSequences from '../../components/crm/SalesSequences';
import MessageComposer, { composerDraftClass, composerSendClass } from '../../components/crm/MessageComposer';
import ConversationMessage from '../../components/crm/ConversationMessage';
import ConversationHistory from '../../components/crm/ConversationHistory';
import ConversationAppointment from '../../components/crm/ConversationAppointment';
import ConversationReplyControl from '../../components/crm/ConversationReplyControl';
import ContactPreferenceControl from '../../components/crm/ContactPreferenceControl';
import ProspectingCadence from '../../components/crm/ProspectingCadence';
import IntakeRequestDialog from '../../components/crm/IntakeRequestDialog';
import LeadTags from './LeadTags';

export interface WorkspaceLead {
  id: string;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  line_of_business?: string | null;
  source?: string | null;
  status: string;
  estimated_premium?: number | string | null;
  created_at: string;
  form_payload?: Record<string, unknown> | null;
  account_id?: string | null;
  agent_user_id?: string | null;
  archived_at?: string | null;
}

interface LeadWorkspaceProps {
  lead: WorkspaceLead;
  onClose: () => void;
  /** Called after any change that affects lists outside the drawer (tasks, premium, notes). */
  onChanged: () => void;
  onIntakeRequest?: () => void;
}

interface ConversationItem {
  id: string;
  channel?: string | null;
  direction?: string | null;
  subject?: string | null;
  body?: string | null;
  sent_at?: string | null;
  automation_type?: string | null;
  read_at?: string | null;
  metadata?: Record<string, unknown> | null;
}

interface ProfileContact {
  name?: string;
  position?: string | null;
  email?: string | null;
  phone?: string | null;
}

function Field({ label, value }: { label: string; value: unknown }): JSX.Element | null {
  const str = value === null || value === undefined || value === '' ? null : String(value);
  if (!str) return null;
  return (
    <div className="text-sm">
      <span className="font-semibold text-cui-muted">{label}:</span> <span className="break-all">{str}</span>
    </div>
  );
}

function ProfileSection({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="rounded border border-cui-border/60">
      <div className="border-b border-cui-border/40 bg-cui-light px-3 py-2 text-sm font-semibold text-cui-muted">{title}</div>
      <div className="space-y-1 p-3">{children}</div>
    </div>
  );
}

/** Agent-captured intake from Lead Pipeline → New Lead, shown as labeled answers. */
function AgentIntakeSummary({ intake }: { intake: NonNullable<ReturnType<typeof readIntakeSections>> }): JSX.Element {
  const captured = intake.capturedAt ? new Date(intake.capturedAt).toLocaleString('en-US', { timeZone: 'America/Phoenix', dateStyle: 'medium', timeStyle: 'short' }) : null;
  return (
    <div className="space-y-3">
      <p className="text-xs text-cui-muted">
        {intake.kind === 'commercial' ? 'Commercial' : 'Personal'} lines details captured by an agent
        {intake.capturedBy ? <> · <span className="font-semibold">{intake.capturedBy}</span></> : null}
        {captured ? <> · {captured} (Arizona)</> : null}
      </p>
      {intake.sections.map((section) => (
        <ProfileSection key={section.title} title={section.title}>
          {section.fields.length ? (
            <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
              {section.fields.map((field) => (
                <div key={field.label} className="contents">
                  <dt className="text-cui-muted">{field.label}</dt>
                  <dd className="break-words font-semibold text-cui-text">{field.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-sm text-cui-muted">No extra details captured.</p>
          )}
        </ProfileSection>
      ))}
    </div>
  );
}

function ExtrasSection({ extras }: { extras: Record<string, unknown> }): JSX.Element | null {
  const entries = Object.entries(extras).filter(([, value]) => value !== null && value !== undefined && value !== '');
  if (entries.length === 0) return null;
  return (
    <details open className="rounded border border-cui-border/60">
      <summary className="cursor-pointer border-b border-cui-border/40 bg-cui-light px-3 py-2 text-sm font-semibold text-cui-muted">
        Additional Data ({entries.length})
      </summary>
      <table className="w-full text-left text-sm">
        <tbody>
          {entries.map(([key, value]) => (
            <tr key={key} className="border-t border-cui-light first:border-t-0">
              <td className="w-48 px-3 py-1.5 align-top font-semibold text-cui-muted">{key}</td>
              <td className="break-all px-3 py-1.5 text-cui-text">{String(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function money(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(String(value).replace(/[$,]/g, ''));
  if (!Number.isFinite(num)) return String(value);
  return `$${num.toLocaleString()}`;
}

interface CoverageLine {
  renewal?: string | null;
  participants?: string | null;
  carrier?: string | null;
  broker?: string | null;
}

function CoverageSection({ title, line }: { title: string; line: CoverageLine }): JSX.Element | null {
  if (!line.renewal && !line.carrier && !line.broker && !line.participants) return null;
  return (
    <ProfileSection title={title}>
      <Field label="Renewal" value={line.renewal} />
      <Field label="Participants" value={line.participants} />
      <Field label="Carrier" value={line.carrier} />
      <Field label="Broker" value={line.broker} />
    </ProfileSection>
  );
}

function EnrichmentSections({ profile }: { profile: Record<string, unknown> }): JSX.Element | null {
  const enrichment = (profile.enrichment ?? {}) as { fmcsa?: FmcsaRecord; osha?: OshaRecord };
  const fmcsa = enrichment.fmcsa;
  const osha = enrichment.osha;
  if (!fmcsa && !osha) return null;

  const oosLine = (rate: number | null, nationalAvg: string | null): string | null => {
    if (rate === null) return null;
    return nationalAvg ? `${rate}% (national avg ${nationalAvg}%)` : `${rate}%`;
  };

  return (
    <>
      {fmcsa ? (
        <ProfileSection title="DOT Safety Record (FMCSA)">
          <Field label="Match" value={fmcsa.match_method === 'agent_selected_dot'
            ? 'Agent-selected DOT; verify business identity' : 'Name match not confirmed; verify business identity'} />
          <Field label="DOT number" value={fmcsa.dot_number} />
          <Field label="Legal name" value={fmcsa.dba_name ? `${fmcsa.legal_name} (DBA ${fmcsa.dba_name})` : fmcsa.legal_name} />
          <Field label="Operating status" value={fmcsa.operating_status} />
          <Field
            label="Safety rating"
            value={fmcsa.safety_rating ? [fmcsa.safety_rating, fmcsa.safety_rating_date].filter(Boolean).join(' · ') : 'Not reported'}
          />
          <Field label="Power units" value={fmcsa.power_units} />
          <Field label="Drivers" value={fmcsa.drivers} />
          <Field label="Driver out-of-service rate" value={oosLine(fmcsa.driver_oos_rate, fmcsa.driver_oos_national_avg)} />
          <Field label="Vehicle out-of-service rate" value={oosLine(fmcsa.vehicle_oos_rate, fmcsa.vehicle_oos_national_avg)} />
          {fmcsa.crashes_total !== null ? (
            <Field
              label="Crashes (24 mo)"
              value={`${fmcsa.crashes_total} total · ${fmcsa.crashes_fatal ?? 'Unknown'} fatal · ${fmcsa.crashes_injury ?? 'Unknown'} injury · ${fmcsa.crashes_tow ?? 'Unknown'} tow-away`}
            />
          ) : null}
          <Field label="Inspections (24 mo)" value={fmcsa.inspections_total} />
          <Field label="Physical address" value={fmcsa.physical_address} />
          <Field label="Retrieved" value={prettyDateTime(fmcsa.fetched_at)} />
        </ProfileSection>
      ) : null}

      {osha ? (
        <ProfileSection title={`OSHA Inspection History (${osha.total_inspections})`}>
          {osha.total_inspections === 0 ? (
            <p className="text-sm text-cui-muted">No federal OSHA inspections on record for this name and state.</p>
          ) : (
            <>
              <Field label="Total current penalties" value={money(osha.total_penalties)} />
              {osha.inspections.slice(0, 10).map((inspection) => {
                const violations = [
                  inspection.violations_serious ? `${inspection.violations_serious} serious` : null,
                  inspection.violations_willful ? `${inspection.violations_willful} willful` : null,
                  inspection.violations_repeat ? `${inspection.violations_repeat} repeat` : null,
                  inspection.violations_other ? `${inspection.violations_other} other` : null,
                ].filter(Boolean);
                return (
                  <div key={inspection.activity_nr} className="border-t border-cui-light pt-1.5 text-sm first:border-t-0 first:pt-0">
                    <p className="font-semibold text-cui-text">
                      {[inspection.open_date, inspection.inspection_type, inspection.case_status].filter(Boolean).join(' · ') || 'Inspection'}
                    </p>
                    <p className="text-xs text-cui-muted">
                      {[
                        [inspection.city, inspection.state].filter(Boolean).join(', ') || null,
                        violations.length > 0 ? violations.join(', ') : 'No violations recorded',
                        inspection.total_penalty ? `${money(inspection.total_penalty)} penalty` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                );
              })}
            </>
          )}
          <Field label="Retrieved" value={prettyDateTime(osha.fetched_at)} />
          <Field label="Match" value="Name search; establishment identity not confirmed" />
        </ProfileSection>
      ) : null}
    </>
  );
}

function StructuredProfile({ profile, commercial }: { profile: Record<string, unknown>; commercial: boolean }): JSX.Element | null {
  const kind = typeof profile.kind === 'string' ? profile.kind : 'generic';
  const extras = (profile.extras ?? {}) as Record<string, unknown>;

  if (kind === 'commercial') {
    const company = (profile.company ?? {}) as Record<string, unknown>;
    const contacts = Array.isArray(profile.contacts) ? (profile.contacts as ProfileContact[]) : [];
    const renewals = readRenewalEvidence(profile.renewals);
    const invalidRenewalFields = Array.isArray(profile.invalid_renewal_fields)
      ? profile.invalid_renewal_fields.filter((field): field is string => typeof field === 'string') : [];
    const risks = Array.isArray(profile.risk_signals) ? (profile.risk_signals as string[]) : [];
    const contractAwards = Array.isArray(profile.contract_awards) ? (profile.contract_awards as string[]) : [];
    const workersComp = (profile.workers_comp ?? {}) as CoverageLine;
    const pension = (profile.pension ?? {}) as CoverageLine;
    const benefits = (profile.benefits ?? {}) as CoverageLine;
    const liability = (profile.liability ?? {}) as Record<string, unknown>;
    const osha = (profile.osha ?? {}) as Record<string, unknown>;
    const dot = (profile.dot ?? {}) as Record<string, unknown>;
    const dotSignals = Array.isArray(dot.signals) ? (dot.signals as string[]) : [];
    const fin990 = (profile.financials_990 ?? {}) as Record<string, unknown>;
    const dotLine = (bucket: unknown): string | null => {
      const item = (bucket ?? {}) as Record<string, unknown>;
      const parts = [item.xdate, item.carrier].filter((v) => typeof v === 'string' && v);
      return parts.length > 0 ? parts.join(' · ') : null;
    };
    const hasDot = Boolean(
      dot.units || dot.drivers || dot.violations || dot.intrastate || dot.interstate ||
      dotLine(dot.bipd_primary) || dotLine(dot.bipd_excess) || dotLine(dot.cargo) || dotLine(dot.surety) || dotSignals.length > 0,
    );
    const has990 = Boolean(fin990.revenue || fin990.expenses || fin990.net_assets || fin990.insurance_expenses || fin990.report_type);

    return (
      <div className="space-y-4">
        {invalidRenewalFields.length ? (
          <p className="text-xs text-cui-danger">Review invalid source dates: {invalidRenewalFields.join(', ')}. These dates were excluded from renewal tasks.</p>
        ) : null}
        <ProfileSection title="Company">
          <Field label="Industry" value={company.industry} />
          <Field label="NAICS" value={company.naics} />
          <Field label="NAICS list" value={company.naics_list} />
          <Field label="Sales range" value={company.sales_range} />
          <Field label="Employees" value={company.employees} />
          <Field label="EIN" value={company.ein} />
          <Field label="Website" value={company.website} />
          <Field label="LinkedIn" value={company.linkedin} />
          <Field label="HQ phone" value={company.hq_phone} />
        </ProfileSection>

        {contacts.length > 0 ? (
          <ProfileSection title={`Contacts (${contacts.length})`}>
            {contacts.map((contact, index) => (
              <div key={`${contact.name}-${index}`} className="rounded bg-cui-light/60 px-2.5 py-1.5 text-sm">
                <p className="font-semibold text-cui-text">
                  {contact.name}
                  {contact.position ? <span className="font-normal text-cui-muted"> — {contact.position}</span> : null}
                </p>
                <p className="text-xs text-cui-muted">{[contact.phone, contact.email].filter(Boolean).join(' · ') || '--'}</p>
              </div>
            ))}
          </ProfileSection>
        ) : null}

        {renewals.length > 0 ? (
          <ProfileSection title="Renewal Calendar">
            {renewals.map((renewal, index) => (
              <div key={`${renewal.type}-${index}`} className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-cui-text">{renewal.type}</span>
                <span className="text-cui-muted">
                  {renewalEvidenceLabel(renewal)}
                  {renewal.carrier ? ` · ${renewal.carrier}` : ''}
                </span>
              </div>
            ))}
          </ProfileSection>
        ) : null}

        <CoverageSection title="Workers Comp (vendor reported)" line={workersComp} />
        <CoverageSection title="Pension (vendor reported)" line={pension} />
        <CoverageSection title="Benefits (vendor reported)" line={benefits} />

        {liability.gl_xdate || liability.commercial_auto_xdate || liability.fidelity_bond ? (
          <ProfileSection title="Liability">
            <Field label="GL renewal month (predicted)" value={typeof liability.gl_xdate === 'string' ? liability.gl_xdate.slice(0, 7) : null} />
            <Field label="Commercial Auto renewal month (predicted)" value={typeof liability.commercial_auto_xdate === 'string' ? liability.commercial_auto_xdate.slice(0, 7) : null} />
            <Field label="Fidelity bond" value={money(liability.fidelity_bond)} />
          </ProfileSection>
        ) : null}

        {commercial && (osha.safety_violations || osha.health_violations) ? (
          <ProfileSection title="OSHA">
            <Field label="Safety violations" value={osha.safety_violations} />
            <Field label="Health violations" value={osha.health_violations} />
          </ProfileSection>
        ) : null}

        {commercial && hasDot ? (
          <ProfileSection title="DOT / Fleet">
            <Field label="Units" value={dot.units} />
            <Field label="Drivers" value={dot.drivers} />
            <Field label="Violations" value={dot.violations} />
            <Field label="Intrastate" value={dot.intrastate} />
            <Field label="Interstate" value={dot.interstate} />
            <Field label="BIPD Primary" value={dotLine(dot.bipd_primary)} />
            <Field label="BIPD Excess" value={dotLine(dot.bipd_excess)} />
            <Field label="Cargo" value={dotLine(dot.cargo)} />
            <Field label="Surety" value={dotLine(dot.surety)} />
            {dotSignals.length > 0 ? (
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm text-cui-text">
                {dotSignals.map((signal, index) => (
                  <li key={index}>{signal}</li>
                ))}
              </ul>
            ) : null}
          </ProfileSection>
        ) : null}

        {has990 ? (
          <ProfileSection title="990 Financials">
            <Field label="Report" value={[fin990.report_type, fin990.report_year].filter(Boolean).join(' · ')} />
            <Field label="Revenue" value={money(fin990.revenue)} />
            <Field label="Expenses" value={money(fin990.expenses)} />
            <Field label="Net assets" value={money(fin990.net_assets)} />
            <Field label="Insurance spend" value={money(fin990.insurance_expenses)} />
          </ProfileSection>
        ) : null}

        {contractAwards.length > 0 ? (
          <ProfileSection title={`Government Contract Awards (${contractAwards.length})`}>
            <ul className="list-disc space-y-0.5 pl-4 text-sm text-cui-text">
              {contractAwards.map((award, index) => (
                <li key={index} className="break-all">{award}</li>
              ))}
            </ul>
          </ProfileSection>
        ) : null}

        {risks.length > 0 ? (
          <ProfileSection title="Risk Signals">
            <ul className="list-disc space-y-0.5 pl-4 text-sm text-cui-text">
              {risks.map((risk, index) => (
                <li key={index}>{risk}</li>
              ))}
            </ul>
          </ProfileSection>
        ) : null}

        {commercial ? <EnrichmentSections profile={profile} /> : null}

        <ExtrasSection extras={extras} />
      </div>
    );
  }

  if (kind === 'personal_auto') {
    const demographics = (profile.demographics ?? {}) as Record<string, unknown>;
    const vehicles = Array.isArray(profile.vehicles) ? (profile.vehicles as Array<Record<string, unknown>>) : [];
    const compliance = (profile.compliance ?? {}) as Record<string, unknown>;

    return (
      <div className="space-y-4">
        <ProfileSection title="Applicant">
          <Field label="DOB" value={demographics.dob} />
          <Field label="Gender" value={demographics.gender} />
          <Field label="Marital status" value={demographics.marital_status} />
          <Field label="Homeowner" value={demographics.homeowner === 'Y' ? 'Yes — bundle opportunity' : demographics.homeowner} />
        </ProfileSection>

        {vehicles.length > 0 ? (
          <ProfileSection title="Vehicles">
            {vehicles.map((vehicle, index) => (
              <div key={index} className="text-sm text-cui-text">
                <p className="font-semibold">
                  {[vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Vehicle'}
                </p>
                <p className="text-xs text-cui-muted">
                  {[
                    vehicle.annual_mileage ? `${vehicle.annual_mileage} mi/yr` : null,
                    vehicle.ownership,
                    vehicle.main_use,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '--'}
                </p>
              </div>
            ))}
          </ProfileSection>
        ) : null}

        <ProfileSection title="Coverage">
          <Field label="Requested coverage" value={profile.coverage} />
          <Field label="Current carrier" value={profile.current_carrier} />
        </ProfileSection>

        {(() => {
          const alternates = (profile.alternate_contacts ?? {}) as Record<string, unknown>;
          const recent = Array.isArray(alternates.recent_emails) ? (alternates.recent_emails as string[]) : [];
          if (!alternates.landline && !alternates.cell && recent.length === 0) return null;
          return (
            <ProfileSection title="Alternate Contact Info">
              <Field label="Landline" value={alternates.landline} />
              <Field label="Cell" value={alternates.cell} />
              <Field label="Other emails" value={recent.join(', ') || null} />
            </ProfileSection>
          );
        })()}

        <ProfileSection title="Compliance (TCPA)">
          <Field label="Jornaya Lead ID" value={compliance.jornaya_lead_id} />
          <Field label="TrustedForm" value={compliance.trusted_form} />
          <Field label="Requested" value={compliance.requested_at} />
          <Field label="IP" value={compliance.ip_address} />
          <Field label="Vendor lead ID" value={compliance.vendor_lead_id} />
        </ProfileSection>

        <ExtrasSection extras={extras} />
      </div>
    );
  }

  return (
    <>
      {commercial ? <EnrichmentSections profile={profile} /> : null}
      <ExtrasSection extras={extras} />
    </>
  );
}

type DrawerTab = 'overview' | 'assets' | 'notes' | 'conversation' | 'tasks' | 'quotes';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fullDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Renders a freeform text blob as readable Q&A: lines shaped like
 * "Question: answer" get a bold label and highlighted answer; raw JSON
 * fragments are dropped; everything else stays as plain text.
 */
function AnswerLines({ text }: { text: string }): JSX.Element | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    // JSON fragments are machine noise; the structured sections cover that data.
    .filter((line) => !/[:=]\s*[{[]/.test(line) && !line.startsWith('{') && !line.startsWith('['));
  if (lines.length === 0) {
    // Everything was machine noise — show the raw text rather than nothing.
    return <p className="whitespace-pre-wrap break-all text-sm text-cui-text">{text}</p>;
  }

  return (
    <div className="space-y-1">
      {lines.map((line, index) => {
        const match = line.match(/^([^:]{2,64}):\s*(.+)$/);
        if (match) {
          return (
            <div key={index} className="text-sm">
              <span className="font-semibold text-cui-muted">{match[1].trim()}:</span>{' '}
              <span className="rounded bg-cui-warning/15 px-1 font-medium text-cui-text">{match[2].trim()}</span>
            </div>
          );
        }
        return (
          <p key={index} className="text-sm font-semibold text-cui-text">
            {line.replace(/:$/, '')}
          </p>
        );
      })}
    </div>
  );
}

/** Paths already rendered by the structured website sections. */
const WEBSITE_RENDERED_PATHS = new Set([
  'id',
  'email',
  'phone',
  'name',
  'fullName',
  'full_name',
  'client_name',
  'source_page',
  'risk_details',
  'message',
  'details',
  'requirements',
  'created_at',
  'status',
  'source',
  'from',
  'line',
  'insurance_line',
  'intake_route',
  'zip',
  'state',
  'address',
  'business',
  'industry',
  'primaryCoverage',
  'vehicleDetails',
  'bundles',
  'preferredContactMethod',
  'pipeline_push',
  'metadata.pipeline',
  'ai_status',
  'producer_id',
  'submission_id',
  'submission_date',
  'submitted_at',
  'line_of_business',
  'needs_enrichment',
  'previous_submissions',
  'metadata.submittedAt',
  'metadata.page',
  'metadata.zip',
  'metadata.businessName',
  'metadata.preferredContactMethod',
  'metadata.guide.label',
  'metadata.guide.category',
  'metadata.guide.tier',
  'metadata.guide.message',
  'metadata.guide.summary',
  'metadata.assets.auto.year',
  'metadata.assets.auto.make',
  'metadata.assets.auto.model',
  'metadata.assets.auto.vin',
  'metadata.assets.home.address',
  'metadata.assets.business.industry',
  'metadata.assets.bundleSelections',
  'metadata.routing.fullName',
  'metadata.routing.email',
  'metadata.routing.phone',
  'metadata.routing.zipCode',
  'metadata.routingContext.sourceChannel',
  'metadata.routingContext.priorityTier',
]);

/**
 * Whole subtrees that only duplicate the Q&A already shown in
 * "What They Asked For" (the website mirrors answers as key-value maps).
 */
const WEBSITE_SKIPPED_SUBTREES = [
  '_intake',
  'metadata.businessReview',
  'lead_context',
  'metadata.notification',
  'metadata.contactConsent',
];

/** Flattens every leaf value not already shown, so no submitted data is hidden. */
function collectRemainingData(value: unknown, path: string, out: Array<[string, string]>): void {
  if (WEBSITE_RENDERED_PATHS.has(path)) return;
  if (WEBSITE_SKIPPED_SUBTREES.some((subtree) => path === subtree || path.startsWith(`${subtree}.`))) return;
  if (value === null || value === undefined || value === '') return;
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item !== 'object' || item === null)) {
      const joined = value.map((item) => String(item)).filter(Boolean).join(', ');
      if (joined) out.push([path, joined]);
      return;
    }
    value.forEach((item, index) => collectRemainingData(item, `${path}[${index + 1}]`, out));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      collectRemainingData(child, path ? `${path}.${key}` : key, out);
    }
    return;
  }
  if (typeof value === 'boolean') {
    out.push([path, value ? 'Yes' : 'No']);
    return;
  }
  out.push([path, String(value)]);
}

function pathLabel(path: string): string {
  return path
    .split('.')
    .map((segment) => humanizeKey(segment))
    .join(' · ');
}

/** Structured view of a website quote-request submission. */
function WebsiteSubmission({ payload }: { payload: Record<string, unknown> }): JSX.Element {
  const metadata = isRecord(payload.metadata) ? payload.metadata : {};
  const guide = isRecord(metadata.guide) ? metadata.guide : {};
  const assets = isRecord(metadata.assets) ? metadata.assets : {};
  const routing = isRecord(metadata.routing) ? metadata.routing : {};
  const routingContext = isRecord(metadata.routingContext) ? metadata.routingContext : {};
  const auto = isRecord(assets.auto) ? assets.auto : {};
  const home = isRecord(assets.home) ? assets.home : {};
  const business = isRecord(assets.business) ? assets.business : {};

  const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const consent = isRecord(metadata.contactConsent) ? metadata.contactConsent : {};
  const businessReview = isRecord(metadata.businessReview) ? metadata.businessReview : {};
  const submittedAt = fullDateTime(
    text(metadata.submittedAt) ??
      text(payload.submission_date as string) ??
      text(consent.recordedAt) ??
      text(payload.created_at as string),
  );

  const requested =
    [text(guide.label) ?? text(guide.category), text(guide.tier)].filter(Boolean).join(' · ') ||
    text(payload.insurance_line as string) ||
    text(payload.line as string) ||
    '';
  const bundles = Array.isArray(assets.bundleSelections)
    ? (assets.bundleSelections as unknown[]).map((item) => String(item)).filter(Boolean)
    : [];

  const vehicle = [text(auto.year), text(auto.make), text(auto.model)].filter(Boolean).join(' ');
  // The Q&A text lives in different fields depending on which website form was used.
  const answersText =
    text(guide.message) ??
    text(payload.message as string) ??
    text(payload.risk_details as string) ??
    text(payload.details as string) ??
    text(payload.requirements as string);

  const previousSubmissions = Array.isArray(payload.previous_submissions)
    ? (payload.previous_submissions as Array<Record<string, unknown>>)
    : [];

  const remaining: Array<[string, string]> = [];
  collectRemainingData(payload, '', remaining);

  return (
    <div className="space-y-4">
      <ProfileSection title={previousSubmissions.length > 0 ? 'Latest Website Submission' : 'Website Submission'}>
        <Field label="Submitted" value={submittedAt} />
        <Field label="Requested" value={requested ? humanizeKey(requested) : null} />
        <Field label="Priority" value={text(routingContext.priorityTier) ? humanizeKey(String(routingContext.priorityTier)) : null} />
        <Field
          label="From"
          value={text(routingContext.sourceChannel) ?? text(payload.source_page as string) ?? text(payload.from as string) ?? text(metadata.page)}
        />
        <Field label="Business name" value={text(metadata.businessName)} />
        <Field
          label="Industry"
          value={text(businessReview.industry) ? humanizeKey(String(businessReview.industry)) : null}
        />
        <Field label="What they do" value={text(businessReview.activity)} />
        <Field
          label="Preferred contact"
          value={text(metadata.preferredContactMethod) ? humanizeKey(String(metadata.preferredContactMethod)) : null}
        />
        {bundles.length > 0 ? <Field label="Also interested in" value={bundles.join(', ')} /> : null}
      </ProfileSection>

      {answersText ? (
        <ProfileSection title="What They Asked For">
          <AnswerLines text={answersText} />
        </ProfileSection>
      ) : null}

      {vehicle || text(auto.vin) || text(home.address) || text(business.industry) ? (
        <ProfileSection title="Assets Mentioned">
          <Field label="Vehicle" value={vehicle || null} />
          <Field label="VIN" value={text(auto.vin)} />
          <Field label="Home address" value={text(home.address)} />
          <Field label="Business industry" value={text(business.industry)} />
        </ProfileSection>
      ) : null}

      <ProfileSection title="Contact Provided">
        <Field
          label="Name"
          value={
            text(routing.fullName) ??
            text(payload.client_name as string) ??
            text(payload.fullName as string) ??
            text(payload.name as string)
          }
        />
        <Field label="Email" value={text(routing.email) ?? text(payload.email as string)} />
        <Field label="Phone" value={formatPhone(text(routing.phone) ?? text(payload.phone as string))} />
        <Field label="ZIP" value={text(routing.zipCode) ?? text(metadata.zip)} />
        {consent.accepted === true ? (
          <Field label="Contact consent" value={`Accepted${text(consent.recordedAt) ? ` — ${fullDateTime(String(consent.recordedAt))}` : ''}`} />
        ) : null}
      </ProfileSection>

      {previousSubmissions.length > 0 ? (
        <details className="rounded border border-cui-border/60">
          <summary className="cursor-pointer border-b border-cui-border/40 bg-cui-light px-3 py-2 text-sm font-semibold text-cui-muted">
            Previous Submissions ({previousSubmissions.length})
          </summary>
          <div className="space-y-3 p-3">
            {[...previousSubmissions].reverse().map((prev, index) => {
              const prevMeta = isRecord(prev.metadata) ? prev.metadata : {};
              const prevGuide = isRecord(prevMeta.guide) ? prevMeta.guide : {};
              const prevText =
                (typeof prevGuide.message === 'string' && prevGuide.message.trim()) ||
                (typeof prev.message === 'string' && prev.message.trim()) ||
                (typeof prev.risk_details === 'string' && prev.risk_details.trim()) ||
                (typeof prev.details === 'string' && prev.details.trim()) ||
                null;
              const when =
                fullDateTime(typeof prevMeta.submittedAt === 'string' ? prevMeta.submittedAt : null) ??
                fullDateTime(typeof prev.submission_date === 'string' ? prev.submission_date : null) ??
                fullDateTime(typeof prev.created_at === 'string' ? prev.created_at : null);
              return (
                <div key={index} className="rounded border border-cui-border/40 p-2.5">
                  <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-cui-muted">{when ?? `Submission ${previousSubmissions.length - index}`}</p>
                  {prevText ? <AnswerLines text={prevText} /> : <p className="text-sm text-cui-muted">No details captured.</p>}
                </div>
              );
            })}
          </div>
        </details>
      ) : null}

      {remaining.length > 0 ? (
        <details className="rounded border border-cui-border/60">
          <summary className="cursor-pointer border-b border-cui-border/40 bg-cui-light px-3 py-2 text-sm font-semibold text-cui-muted">
            Additional Details ({remaining.length})
          </summary>
          <table className="w-full text-left text-sm">
            <tbody>
              {remaining.map(([path, value]) => (
                <tr key={path} className="border-t border-cui-light first:border-t-0">
                  <td className="w-56 px-3 py-1.5 align-top font-semibold text-cui-muted">{pathLabel(path)}</td>
                  <td className="break-all px-3 py-1.5 font-medium text-cui-text">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}

/** snake_case / camelCase keys become readable labels. */
function humanizeKey(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

/** Displays US phone numbers as (xxx) xxx-xxxx regardless of stored format. */
function formatPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  const core = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (core.length !== 10) return value;
  return `(${core.slice(0, 3)}) ${core.slice(3, 6)}-${core.slice(6)}`;
}

function renderPayloadValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => renderPayloadValue(item)).join(', ');
  if (value === null || typeof value === 'undefined') return '--';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function prettyDateTime(value: string | null | undefined): string {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function toNumber(value: number | string | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[$,]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function statusBadgeTone(status: string): string {
  if (status === 'won') return 'bg-cui-success/15 text-cui-success';
  if (status === 'lost') return 'bg-cui-danger/15 text-cui-danger';
  if (status === 'quoted') return 'bg-cui-warning/20 text-amber-700';
  if (status === 'contacted') return 'bg-cui-primary/15 text-cui-primary';
  if (status === 'inactive') return 'bg-cui-light text-cui-muted';
  return 'bg-cui-info/15 text-cui-info';
}

export default function LeadWorkspace({ lead: initialLead, onClose, onChanged, onIntakeRequest }: LeadWorkspaceProps): JSX.Element {
  const access = useStaffAccess();
  const canAssignLeads = access.mode === 'legacy' || access.grants['leads.open_assign'] === 'agency' || access.grants['leads.assign'] === 'agency';
  const [showIntake, setShowIntake] = useState(false);
  const { navigate, confirmDiscard } = useWorkspaceNavigation();
  const closeWorkspace = (): void => { if (confirmDiscard()) onClose(); };
  const [lead, setLead] = useState(initialLead);
  const [doNotContact, setDoNotContact] = useState(true);
  const [tab, setTab] = useState<DrawerTab>('overview');
  const [visitedTabs, setVisitedTabs] = useState<Set<DrawerTab>>(() => new Set(['overview']));
  useEffect(() => { setVisitedTabs((previous) => previous.has(tab) ? previous : new Set([...previous, tab])); }, [tab]);
  const [error, setError] = useState<string | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [premiumDraft, setPremiumDraft] = useState<string>(() => {
    const value = toNumber(lead.estimated_premium);
    return value > 0 ? String(value) : '';
  });
  const [nameDraft, setNameDraft] = useState<string>(lead.full_name ?? '');
  const [addressDraft, setAddressDraft] = useState<string>(lead.address ?? '');
  const [phoneDraft, setPhoneDraft] = useState<string>(lead.phone ?? '');
  const [emailDraft, setEmailDraft] = useState<string>(lead.email ?? '');
  const [assignmentDraft, setAssignmentDraft] = useState<string>(lead.agent_user_id ?? '');
  const [assignmentBaseline, setAssignmentBaseline] = useState<string>(lead.agent_user_id ?? '');
  const [assignmentMembers, setAssignmentMembers] = useState<Array<{ user_id: string; email: string; team_name: string | null }>>([]);
  const [assignmentRevision, setAssignmentRevision] = useState(0);
  const [assignmentLoading, setAssignmentLoading] = useState(false);
  const [isSavingLead, setIsSavingLead] = useState(false);

  const [openTaskCount, setOpenTaskCount] = useState(0);
  const [recordRefreshToken, setRecordRefreshToken] = useState(0);
  const [intakeIds, setIntakeIds] = useState<string[]>([]);

  // Conversation tab
  const [conversation, setConversation] = useState<ConversationItem[]>([]);
  const [clientId, setClientId] = useState<string | null>(lead.account_id ?? null);
  const [isLoadingConversation, setIsLoadingConversation] = useState(false);
  const [hasLoadedConversation, setHasLoadedConversation] = useState(false);
  const [conversationNext, setConversationNext] = useState<number | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [conversationNotice, setConversationNotice] = useState<string | null>(null);
  const [subjectDraft, setSubjectDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const { bodyDocument, setBodyDocument } = useEmailDocument(bodyDraft);
  const [emailProvider, setEmailProvider] = useState<'default' | 'gmail'>('default');
  const [replyId, setReplyId] = useState('');
  useEffect(() => { setReplyId(''); }, [lead.id, emailProvider]);
  const [isSending, setIsSending] = useState(false);
  const [isDrafting, setIsDrafting] = useState(false);
  const sendRequest = useRef<string | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [citedSignals, setCitedSignals] = useState<string[]>([]);
  const [includeDossierInAiDraft, setIncludeDossierInAiDraft] = useState(false);
  const [draftDossierFacts, setDraftDossierFacts] = useState<string[]>([]);
  const [draftRequestedDossier, setDraftRequestedDossier] = useState(false);
  const [draftTemplate, setDraftTemplate] = useState('');
  const [salesTemplate, setSalesTemplate] = useState<SelectedSalesTemplate | null>(null);
  useUnsavedChanges(Boolean(subjectDraft || bodyDraft));
  const { confirmDiscard: confirmEditDiscard } = useUnsavedChanges(isEditing && (nameDraft !== (lead.full_name ?? '')
    || addressDraft !== (lead.address ?? '') || phoneDraft !== (lead.phone ?? '') || emailDraft !== (lead.email ?? '')
    || premiumDraft !== (toNumber(lead.estimated_premium) > 0 ? String(toNumber(lead.estimated_premium)) : '')
    || assignmentDraft !== assignmentBaseline));

  // Pre-call talking points (Overview tab)
  const [talkingPoints, setTalkingPoints] = useState<string[] | null>(null);
  const [talkingPointCitations, setTalkingPointCitations] = useState<string[]>([]);
  const [includeDossierInTalkingPoints, setIncludeDossierInTalkingPoints] = useState(false);
  const [talkingPointsDossierRequested, setTalkingPointsDossierRequested] = useState(false);
  const [talkingPointsDossierFacts, setTalkingPointsDossierFacts] = useState<string[]>([]);
  const [isLoadingPoints, setIsLoadingPoints] = useState(false);

  // Public-records enrichment (Overview tab)
  const [enrichingSource, setEnrichingSource] = useState<'fmcsa' | 'osha' | null>(null);
  const [fmcsaCandidates, setFmcsaCandidates] = useState<FmcsaCandidate[] | null>(null);
  const [enrichMessage, setEnrichMessage] = useState<string | null>(null);

  // Outreach sequence (Overview tab)
  const [sequence, setSequence] = useState<{
    id: string;
    status: string;
    current_step: number;
    total_steps: number;
    next_send_at: string | null;
  } | null>(null);
  const [isEnrolling, setIsEnrolling] = useState(false);
  const [sequenceNotice, setSequenceNotice] = useState<string | null>(null);

  // Full record (the list omits heavy vendor payloads for speed).
  const [fullPayload, setFullPayload] = useState<Record<string, unknown> | null>(lead.form_payload ?? null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  const loadFullPayload = useCallback(async (): Promise<void> => {
    try {
      const detail = await workspaceFetch<WorkspaceLead & { intake_event_ids: string[] }>(`/api/leads/${encodeURIComponent(lead.id)}`);
      setLead(detail);
      setFullPayload(detail.form_payload ?? null);
      setClientId(detail.account_id ?? null);
      setIntakeIds(detail.intake_event_ids);
      setProfileLoaded(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load the full lead profile.');
    }
  }, [lead.id]);

  useEffect(() => {
    void loadFullPayload();
  }, [loadFullPayload]);

  useEffect(() => {
    if (!intakeIds.length) return;
    void workspaceFetch('/api/leads/attention', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: intakeIds, action: 'opened' }),
    }).then(() => {
      window.dispatchEvent(new Event(INTAKE_QUEUE_CHANGED));
    }).catch((failure: unknown) => {
      setError(failure instanceof Error ? failure.message : 'The profile opened, but the new-request alert could not be cleared.');
    });
  }, [intakeIds]);

  const onAccountLinked = useCallback((id: string): void => {
    setClientId(id);
    setRecordRefreshToken((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/outreach/enroll?lead_id=${encodeURIComponent(lead.id)}`, { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as { enrollment: typeof sequence };
        if (!cancelled) setSequence(payload.enrollment);
      } catch {
        // Sequence status is non-critical.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id]);

  const enrollInSequence = async (): Promise<void> => {
    setIsEnrolling(true);
    setSequenceNotice(null);
    try {
      const res = await fetch('/api/outreach/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lead_id: lead.id }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        enrollment?: { id: string; status: string; current_step: number; total_steps: number; next_send_at: string | null };
        message?: string;
      };
      if (!res.ok || !payload.enrollment) {
        setSequenceNotice(payload.message ?? 'Enrollment failed.');
        return;
      }
      setSequence(payload.enrollment);
      setSequenceNotice(payload.message ?? 'Enrolled.');
    } catch {
      setSequenceNotice('Enrollment failed.');
    } finally {
      setIsEnrolling(false);
    }
  };

  useEffect(() => {
    // Deep links such as /leads?lead=<id>&tab=conversation open the thread directly.
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested === 'conversation') setTab('conversation');
  }, []);

  const conversationRequest = useRef(0);
  const emailReceipts = useEmailReceipts(lead.email, tab === 'conversation');
  /** Loads the thread; inbound messages are marked read only after a successful load while the tab is shown. */
  const loadConversation = useCallback(async (options: { markRead: boolean; offset?: number; silent?: boolean }): Promise<void> => {
    const requestId = ++conversationRequest.current;
    if (!options.silent) setIsLoadingConversation(true);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(lead.id)}/conversation?offset=${options.offset ?? 0}`, { cache: 'no-store' });
      if (requestId !== conversationRequest.current) return;
      if (!res.ok) {
        setConversationError(await readErrorMessage(res, 'The conversation could not be loaded'));
        return;
      }
      const payload = (await res.json()) as { clientId: string | null; items: ConversationItem[]; nextOffset?: number | null };
      if (requestId !== conversationRequest.current) return;
      setClientId(payload.clientId);
      setConversation((current) => [...new Map([...(options.offset || options.silent ? current : []), ...payload.items].map((item) => [item.id, item])).values()]
        .sort((a, b) => new Date(a.sent_at ?? 0).getTime() - new Date(b.sent_at ?? 0).getTime() || a.id.localeCompare(b.id)));
      if (!options.silent) setConversationNext(payload.nextOffset ?? null);
      setHasLoadedConversation(true);
      setConversationError(null);

      const unread = unreadInboundIds(payload.items.map((item) => ({ id: item.id, direction: item.direction ?? null, read_at: item.read_at ?? null })));
      if (!options.markRead || unread.length === 0 || document.visibilityState !== 'visible') return;
      const marked = await markMessagesRead(unread);
      if (requestId !== conversationRequest.current) return;
      if (!marked.ok) {
        setConversationError(`${marked.message} These messages still show as unread.`);
        return;
      }
      const readAt = new Date().toISOString();
      setConversation((items) => items.map((item) => (unread.includes(item.id) ? { ...item, read_at: readAt } : item)));
      window.dispatchEvent(new Event(MESSAGES_READ_EVENT));
      onChanged();
    } catch {
      if (requestId === conversationRequest.current) setConversationError('The conversation could not be loaded. Check your connection.');
    } finally {
      if (requestId === conversationRequest.current) setIsLoadingConversation(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id]);

  useEffect(() => {
    if (tab !== 'conversation') return;
    void loadConversation({ markRead: true });
  }, [tab, loadConversation, recordRefreshToken]);

  useEffect(() => {
    if (tab !== 'conversation') return;
    return watchConversationUpdates(() => loadConversation({ markRead: true, silent: true }));
  }, [tab, loadConversation]);

  const setEditing = (open: boolean): void => {
    if (isSavingLead) return;
    if (!open && !confirmEditDiscard()) return;
    if (open) {
      setNameDraft(lead.full_name);
      setPhoneDraft(lead.phone ?? '');
      setEmailDraft(lead.email ?? '');
      setAddressDraft(lead.address ?? '');
      const premium = toNumber(lead.estimated_premium);
      setPremiumDraft(premium > 0 ? String(premium) : '');
      setEditError(null);
    }
    setIsEditing(open);
  };
  useEffect(() => {
    if (!isEditing || !canAssignLeads || lead.archived_at || !isActiveLeadStatus(lead.status)) return;
    const controller = new AbortController();
    setAssignmentLoading(true); setEditError(null);
    void workspaceFetch<{
      lead: { agent_user_id: string | null; revision: number };
      members: Array<{ user_id: string; email: string; team_name: string | null }>;
    }>(`/api/leads/${lead.id}/collaboration`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setAssignmentMembers(result.members);
      setAssignmentDraft(result.lead.agent_user_id ?? '');
      setAssignmentBaseline(result.lead.agent_user_id ?? '');
      setAssignmentRevision(result.lead.revision);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setEditError(failure instanceof Error ? failure.message : 'Assignment options could not load.');
    }).finally(() => { if (!controller.signal.aborted) setAssignmentLoading(false); });
    return () => controller.abort();
  }, [isEditing, canAssignLeads, lead.id, lead.archived_at, lead.status]);

  const saveLeadDetails = async (): Promise<void> => {
    if (isSavingLead) return;
    setIsSavingLead(true);
    setEditError(null);
    try {
      const res = await fetch('/api/leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: lead.id,
          ...(premiumDraft !== (toNumber(lead.estimated_premium) > 0 ? String(toNumber(lead.estimated_premium)) : '')
            ? { estimated_premium: premiumDraft || '0' } : {}),
          full_name: nameDraft.trim() || lead.full_name,
          address: addressDraft.trim(),
          phone: phoneDraft.trim(),
          email: emailDraft.trim().toLowerCase(),
        }),
      });
      if (!res.ok) {
        const failure = (await res.json()) as { message?: string };
        setEditError(failure.message || 'Changes could not be saved. Please try again.');
        return;
      }
      const updated = (await res.json()) as WorkspaceLead;
      if (canAssignLeads && assignmentDraft && assignmentDraft !== assignmentBaseline) {
        const assignment = await fetch(`/api/leads/${encodeURIComponent(lead.id)}/collaboration`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: assignmentDraft, revision: assignmentRevision }),
        });
        if (!assignment.ok) {
          const failure = (await assignment.json()) as { message?: string };
          setLead(updated);
          setEditError(failure.message || 'Lead details saved, but assignment could not be changed.');
          return;
        }
      }
      setLead({ ...updated, agent_user_id: assignmentDraft || updated.agent_user_id });
      setIsEditing(false);
      onChanged();
    } catch {
      setEditError('Changes could not be saved. Please try again.');
    } finally {
      setIsSavingLead(false);
    }
  };

  const draftWithAi = async (): Promise<void> => {
    setIsDrafting(true);
    setError(null);
    setDraftRequestedDossier(false);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(lead.id)}/draft-outreach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'draft',
          instruction: bodyDraft.trim() || undefined,
          template: draftTemplate || undefined,
          include_dossier: includeDossierInAiDraft,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        subject?: string;
        body?: string;
        cited_signals?: string[];
        dossier_requested?: boolean;
        dossier_facts_included?: string[];
        message?: string;
      };
      if (!res.ok || !payload.body) {
        setError(payload.message ?? 'Drafting is unavailable right now.');
        return;
      }
      setSubjectDraft(payload.subject ?? '');
      setBodyDraft(payload.body);
      setSalesTemplate(null);
      sendRequest.current = null;
      setCitedSignals(payload.cited_signals ?? []);
      setDraftRequestedDossier(payload.dossier_requested === true);
      setDraftDossierFacts(payload.dossier_facts_included ?? []);
    } catch {
      setError('Drafting is unavailable right now.');
    } finally {
      setIsDrafting(false);
    }
  };

  const loadTalkingPoints = async (): Promise<void> => {
    setIsLoadingPoints(true);
    setError(null);
    setTalkingPointsDossierRequested(false);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(lead.id)}/draft-outreach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'talking_points', include_dossier: includeDossierInTalkingPoints }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        points?: string[];
        cited_signals?: string[];
        dossier_requested?: boolean;
        dossier_facts_included?: string[];
        message?: string;
      };
      if (!res.ok || !Array.isArray(payload.points)) {
        setError(payload.message ?? 'Talking points are unavailable right now.');
        return;
      }
      setTalkingPoints(payload.points);
      setTalkingPointCitations(payload.cited_signals ?? []);
      setTalkingPointsDossierRequested(payload.dossier_requested === true);
      setTalkingPointsDossierFacts(payload.dossier_facts_included ?? []);
    } catch {
      setError('Talking points are unavailable right now.');
    } finally {
      setIsLoadingPoints(false);
    }
  };

  const sendMessage = async (): Promise<void> => {
    const body = bodyDraft.trim();
    if (!body) return;
    if (!lead.email) {
      setConversationError('This lead has no email address on file.');
      return;
    }

    setIsSending(true);
    setConversationError(null);
    setConversationNotice(null);
    try {
      // Lead-only sends stay on the lead; an account is only used when one is explicitly linked.
      const res = await fetch('/api/communication-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead_id: lead.id,
          client_id: clientId ?? undefined,
          request_id: sendRequest.current ?? (sendRequest.current = crypto.randomUUID()),
          channel: 'email',
          direction: 'outbound',
          subject: subjectDraft.trim() || 'Message from Shield Assurance',
          body,
          automation_type: 'manual',
          ...(emailProvider === 'gmail' ? { email_provider: 'gmail' as const } : {}),
          sales_template: salesTemplate,
          ...(bodyDocument ? { body_document: bodyDocument } : {}),
          ...(replyId ? { reply_to_message_id: replyId } : {}),
          to: lead.email,
        }),
      });

      if (!res.ok) {
        setConversationError(await readErrorMessage(res, 'The email was not sent'));
        return;
      }

      setBodyDraft('');
      setReplyId('');
      setSalesTemplate(null);
      sendRequest.current = null;
      setSubjectDraft('');
      setConversationNotice(null);
      await loadConversation({ markRead: false });
      onChanged();
    } catch {
      setConversationError('The email could not be sent. Check your connection and try again.');
    } finally {
      setIsSending(false);
    }
  };

  const runEnrichment = async (source: 'fmcsa' | 'osha', dotNumber?: string): Promise<void> => {
    setEnrichingSource(source);
    setEnrichMessage(null);
    if (source === 'fmcsa' && !dotNumber) setFmcsaCandidates(null);
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(lead.id)}/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, dot_number: dotNumber }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        saved?: boolean;
        candidates?: FmcsaCandidate[];
        message?: string;
      };
      if (!res.ok) {
        setEnrichMessage(payload.message ?? 'Lookup failed. Please try again.');
        return;
      }
      if (payload.saved) {
        setFmcsaCandidates(null);
        setEnrichMessage(source === 'fmcsa' ? 'DOT safety record saved to this profile.' : 'OSHA history saved to this profile.');
        await loadFullPayload();
        return;
      }
      if (Array.isArray(payload.candidates) && payload.candidates.length > 0) {
        setFmcsaCandidates(payload.candidates);
        setEnrichMessage('Multiple carriers matched — pick the right one below.');
        return;
      }
      setEnrichMessage(payload.message ?? 'No match found.');
    } catch {
      setEnrichMessage('Lookup failed. Please try again.');
    } finally {
      setEnrichingSource(null);
    }
  };

  const structuredProfile = isRecord(fullPayload?.profile) ? fullPayload.profile : null;
  const agentIntake = readIntakeSections(fullPayload);
  // Website quote requests carry a routing/metadata envelope instead of a vendor profile.
  const websitePayload =
    !structuredProfile &&
    fullPayload &&
    (isRecord(fullPayload.metadata) || typeof fullPayload.intake_route === 'string' || typeof fullPayload.client_name === 'string')
      ? fullPayload
      : null;
  const payloadEntries = fullPayload
    ? Object.entries(fullPayload).filter(([key]) => !['_request', 'profile', 'import', 'repaired_at', 'row', 'merged_from'].includes(key))
    : [];
  const requestContext = fullPayload && isRecord(fullPayload._request) ? fullPayload._request : null;
  const imported = isRecord(fullPayload?.import) ? fullPayload.import : null;
  const commercial = profileLoaded && leadHasCommercialContext(lead.line_of_business, fullPayload);

  return (
    <Dialog.Root open={isEditing} onOpenChange={setEditing}>
    <div className="fixed inset-0 z-[90] flex justify-end bg-black/40">
      <div className="absolute inset-0" onClick={closeWorkspace} aria-hidden="true" />
      <aside aria-label="Lead profile" className={`relative flex h-full min-w-0 w-full max-w-xl flex-col bg-white shadow-panel ${tab === 'conversation' ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'}`}>
        {/* Header */}
        <div data-lead-profile-header className="shrink-0 border-b border-slate-700 bg-slate-900 px-3 py-2 [&_h2]:text-white [&_p]:text-slate-300">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-lg font-bold text-cui-text">{lead.full_name}</h2>
                <span className={`rounded px-2 py-0.5 text-[11px] font-bold uppercase ${statusBadgeTone(lead.status)}`}>
                  {LEAD_STATUS_LABELS[lead.status as LeadStatus] ?? lead.status}
                </span>
                {fullPayload?.questionnaire_review === 'needs_review' ? <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">Needs review</span> : null}
              </div>
              <p className="mt-0.5 truncate text-xs text-cui-muted">
                {lead.line_of_business || 'No line of business'} · {lead.source || 'unknown source'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Dialog.Trigger asChild>
                <button type="button" className="rounded border border-slate-600 px-2 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white">
                  Edit
                </button>
              </Dialog.Trigger>
              {clientId && ['new', 'contacted', 'quoted'].includes(lead.status) ? (
                <button type="button" onClick={() => navigate(`/policies?account_id=${clientId}&lead_id=${lead.id}`)}
                  className="rounded border border-cui-primary px-2 py-1.5 text-xs font-semibold text-cui-primary">
                  Record policy
                </button>
              ) : null}
              {lead.phone && !doNotContact ? (
                <a href={`tel:${lead.phone}`} className="rounded border border-slate-600 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white" title={`Call ${lead.phone}`}>
                  <Phone className="h-4 w-4" />
                </a>
              ) : null}
              {lead.email && !doNotContact ? (
                <a href={`mailto:${lead.email}`} className="rounded border border-slate-600 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white" title={`Email ${lead.email}`}>
                  <Mail className="h-4 w-4" />
                </a>
              ) : null}
              <button type="button" onClick={closeWorkspace} className="rounded border border-slate-600 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white" aria-label="Close workspace">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1">
            {(
              [
                ['overview', 'Overview'],
                ['assets', 'Assets'],
                ['quotes', 'Quotes'],
                ['notes', 'Notes'],
                ['conversation', 'Conversation'],
                ['tasks', `Tasks (${openTaskCount})`],
              ] as Array<[DrawerTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
                className={`rounded-t border-b-2 px-3 py-1.5 text-sm font-semibold transition ${
                  tab === key ? 'border-cui-primary bg-white/10 text-white' : 'border-transparent text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <div className="mx-4 mt-3 shrink-0 rounded border border-cui-danger/40 bg-cui-danger/10 px-3 py-2 text-sm text-cui-danger">
            {error}
          </div>
        ) : null}

        {/* Body */}
        <div className={tab === 'conversation' ? 'flex min-h-0 flex-1 flex-col' : 'shrink-0 flex-1 p-4'}>
          <div hidden={tab !== 'quotes'}>{visitedTabs.has('quotes') ? <div className="space-y-4">
            <UnderwritingPacketExport target={{ type: 'lead', id: lead.id }} />
            <QuoteOptionsPanel key={lead.id} target={{ type: 'lead', id: lead.id }} refreshToken={clientId} contact={lead} accountId={clientId}
              active={tab === 'quotes'} onReviewAssets={() => setTab('assets')} onIntakeRequest={onIntakeRequest ?? (() => setShowIntake(true))}
              intakeReview={agentIntake?.sections.find((section) => section.title.startsWith('Review before quoting'))} />
            <LeadDocuments key={lead.id} leadId={lead.id} />
          </div> : null}</div>
          {tab === 'overview' ? (
            <div className="space-y-4">
              <div className="grid gap-2 text-sm md:grid-cols-2">
                <div><span className="font-semibold text-cui-muted">Phone:</span> {formatPhone(lead.phone) || '--'}</div>
                <div className="break-all"><span className="font-semibold text-cui-muted">Email:</span> {lead.email || '--'}</div>
                <div className="md:col-span-2"><span className="font-semibold text-cui-muted">Address:</span> {lead.address || '--'}</div>
                <div><span className="font-semibold text-cui-muted">Created:</span> {prettyDateTime(lead.created_at)}</div>
                <div><span className="font-semibold text-cui-muted">Account:</span> {clientId ? 'Linked' : 'Not linked'}</div>
              </div>
              <LeadAccountLink leadId={lead.id} onLinked={onAccountLinked} />
              <LeadTags key={lead.id} leadId={lead.id} />
              <ContactPreferenceControl type="lead" id={lead.id} onValue={setDoNotContact} onSaved={onChanged} />
              <ProspectingCadence
                key={`prospecting:${lead.id}`}
                leadId={lead.id}
                eligible={['new', 'contacted'].includes(lead.status)}
                blocked={doNotContact}
                onChanged={onChanged}
              />

              {/* Pre-call prep */}
              <div className="rounded border border-cui-primary/30">
                <div className="flex items-center justify-between border-b border-cui-primary/20 bg-cui-primary/5 px-3 py-2">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-cui-primary">
                    <Sparkles className="h-3.5 w-3.5" />
                    Call Prep
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadTalkingPoints()}
                    disabled={isLoadingPoints}
                    className="text-xs font-semibold text-cui-primary hover:underline disabled:opacity-60"
                  >
                    {isLoadingPoints ? 'Preparing…' : talkingPoints ? 'Refresh' : 'Generate talking points'}
                  </button>
                </div>
                <div className="space-y-1 px-3 pt-2">
                  <label className="flex items-start gap-2 text-xs text-cui-muted">
                    <input type="checkbox" checked={includeDossierInTalkingPoints}
                      onChange={(event) => setIncludeDossierInTalkingPoints(event.target.checked)} />
                    <span>Include current confirmed dossier findings in this call prep only</span>
                  </label>
                  <p className="text-[11px] text-cui-muted">
                    Confirmed business findings and their confirmation date are sent to AI only when selected. Internal evidence references stay in the CRM.
                  </p>
                  {talkingPointsDossierRequested ? <p role="status" className="text-[11px] text-cui-muted">
                    {talkingPointsDossierFacts.length > 0
                      ? `Dossier findings included: ${talkingPointsDossierFacts.join(', ')}`
                      : 'No current confirmed dossier findings were available; no dossier content was sent.'}
                  </p> : null}
                </div>
                {talkingPoints ? (
                  <div className="space-y-2 px-3 py-2">
                    <ul className="list-disc space-y-1 pl-4 text-sm text-cui-text">
                      {talkingPoints.map((point, index) => (
                        <li key={index}>{point}</li>
                      ))}
                    </ul>
                    {talkingPointCitations.length > 0 ? <p className="text-[11px] text-cui-muted">
                      Grounded in: {talkingPointCitations.join(' · ')}
                    </p> : null}
                  </div>
                ) : (
                  <p className="px-3 py-2 text-xs text-cui-muted">
                    Generate conversation starters and risk observations from this lead&rsquo;s profile before you call.
                  </p>
                )}
              </div>

              {/* Outreach sequence */}
              <div className="rounded border border-cui-border/60">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cui-border/40 bg-cui-light px-3 py-2">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-cui-muted">
                    <Mail className="h-3.5 w-3.5" />
                    Email Sequence
                  </p>
                  {!sequence || ['replied', 'completed', 'cancelled'].includes(sequence.status) ? (
                    <button
                      type="button"
                      onClick={() => void enrollInSequence()}
                      disabled={isEnrolling || !lead.email}
                      className="rounded bg-cui-primary px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-cui-primary/90 disabled:opacity-60"
                    >
                      {isEnrolling ? 'Enrolling…' : sequence ? 'Start a new sequence' : 'Start email sequence'}
                    </button>
                  ) : (
                    <a href="/outreach" className="text-xs font-semibold text-cui-primary hover:underline">
                      Manage in Outreach
                    </a>
                  )}
                </div>
                <p className="px-3 py-2 text-xs text-cui-muted">
                  {sequenceNotice
                    ? sequenceNotice
                    : sequence
                      ? sequence.status === 'active'
                        ? `Active — ${sequence.current_step} of ${sequence.total_steps} emails sent${sequence.next_send_at ? `, next ${prettyDateTime(sequence.next_send_at)}` : ''}.`
                        : sequence.status === 'paused'
                          ? 'Paused — resume it from the Outreach page.'
                          : sequence.status === 'replied'
                            ? 'They replied — sequence stopped, follow up personally.'
                            : sequence.status === 'opted_out'
                              ? 'This address opted out of outreach emails.'
                              : `Sequence ${sequence.status}.`
                      : lead.email
                        ? 'Enroll to send a short series of fact-grounded emails. Drafts wait for your approval; a reply stops everything.'
                        : 'Add an email address to enroll this lead in a sequence.'}
                </p>
              </div>

              {structuredProfile ? <StructuredProfile profile={structuredProfile} commercial={commercial} /> : null}
              <LeadResearchFacts key={`research:${lead.id}`} leadId={lead.id} />
              {imported ? <div className="flex items-center justify-between gap-3 rounded border border-cui-border/60 bg-cui-light px-3 py-2">
                <span className="text-sm font-semibold">Imported evidence</span>
                <InfoHint label="About imported evidence">
                  <span className="block">Vendor-reported information; verify before relying on it.</span>
                  {imported?.file_name ? <span className="mt-1 block break-all">Source: {String(imported.file_name)}</span> : null}
                  {typeof imported?.observed_at === 'string' ? <span className="mt-1 block">Captured: {prettyDateTime(imported.observed_at)}</span> : null}
                </InfoHint>
              </div> : null}

              {/* Public-records enrichment */}
              {commercial ? <div className="rounded border border-cui-border/60">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cui-border/40 bg-cui-light px-3 py-2">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-cui-muted">
                    <Landmark className="h-3.5 w-3.5" />
                    Public Records
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runEnrichment('fmcsa')}
                      disabled={enrichingSource !== null}
                      className="rounded border border-cui-border bg-white px-2.5 py-1 text-xs font-semibold text-cui-text transition hover:bg-cui-light disabled:opacity-60"
                    >
                      {enrichingSource === 'fmcsa' ? 'Checking DOT…' : 'Pull DOT safety record'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runEnrichment('osha')}
                      disabled={enrichingSource !== null}
                      className="rounded border border-cui-border bg-white px-2.5 py-1 text-xs font-semibold text-cui-text transition hover:bg-cui-light disabled:opacity-60"
                    >
                      {enrichingSource === 'osha' ? 'Checking OSHA…' : 'Pull OSHA history'}
                    </button>
                  </div>
                </div>
                {enrichMessage ? <p className="px-3 py-2 text-xs text-cui-muted">{enrichMessage}</p> : null}
                {fmcsaCandidates && fmcsaCandidates.length > 0 ? (
                  <div className="divide-y divide-cui-light">
                    {fmcsaCandidates.map((candidate) => (
                      <div key={candidate.dot_number} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0 text-sm">
                          <p className="truncate font-semibold text-cui-text">{candidate.legal_name}</p>
                          <p className="text-xs text-cui-muted">
                            DOT #{candidate.dot_number}
                            {candidate.city || candidate.state ? ` · ${[candidate.city, candidate.state].filter(Boolean).join(', ')}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void runEnrichment('fmcsa', candidate.dot_number)}
                          disabled={enrichingSource !== null}
                          className="shrink-0 rounded bg-cui-primary px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-cui-primary/90 disabled:opacity-60"
                        >
                          This one
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                {!enrichMessage && !fmcsaCandidates ? (
                  <p className="px-3 py-2 text-xs text-cui-muted">
                    Pull free government data for this business: FMCSA carrier safety (fleet size, crashes, out-of-service rates) and OSHA
                    inspection history. Results are saved to the profile and used by Call Prep and drafting.
                  </p>
                ) : null}
              </div> : null}

              {websitePayload ? <WebsiteSubmission payload={websitePayload} /> : null}

              {agentIntake ? <AgentIntakeSummary intake={agentIntake} /> : null}

              {!structuredProfile && !websitePayload && !agentIntake && payloadEntries.length > 0 ? (
                <div className="rounded border border-cui-border/60">
                  <div className="border-b border-cui-border/40 bg-cui-light px-3 py-2 text-sm font-semibold text-cui-muted">Submitted Fields</div>
                  <table className="w-full text-left text-sm">
                    <tbody>
                      {payloadEntries.map(([key, value]) => (
                        <tr key={key} className="border-t border-cui-light first:border-t-0">
                          <td className="w-40 px-3 py-1.5 align-top font-semibold text-cui-muted">{humanizeKey(key)}</td>
                          <td className="break-all px-3 py-1.5">
                            {typeof value === 'string' && value.includes('\n') ? (
                              <AnswerLines text={value} />
                            ) : (
                              <span className="font-medium text-cui-text">{renderPayloadValue(value)}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {requestContext ? (
                <div className="rounded border border-cui-border/60">
                  <div className="border-b border-cui-border/40 bg-cui-light px-3 py-2 text-sm font-semibold text-cui-muted">Request Context</div>
                  <div className="space-y-1 p-3 text-sm">
                    <p><span className="font-semibold text-cui-muted">Referrer:</span> {renderPayloadValue(requestContext.referer)}</p>
                    <p className="break-all"><span className="font-semibold text-cui-muted">User Agent:</span> {renderPayloadValue(requestContext.user_agent)}</p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'conversation' ? (
            <ConversationHistory key={lead.id} revision={conversation.map((item) => `${item.id}:${item.sent_at}:${item.body}`).join('|')}>
              {emailReceipts.error ? <p role="alert" className="text-sm text-cui-danger">{emailReceipts.error}</p> : null}
              {conversationError ? (
                <div role="alert" className="flex items-center gap-2 rounded border border-cui-danger/40 bg-cui-danger/10 px-3 py-1.5 text-sm text-cui-danger">
                  <span className="flex-1">{conversationError}</span>
                  <button type="button" className="text-xs font-semibold underline" onClick={() => void loadConversation({ markRead: true })}>Retry</button>
                </div>
              ) : null}
              {isLoadingConversation && !hasLoadedConversation ? <p className="text-sm text-cui-muted">Loading conversation…</p> : null}
              {conversationNext !== null ? <button disabled={isLoadingConversation} className="text-sm font-semibold text-cui-primary" onClick={() => void loadConversation({ markRead: true, offset: conversationNext })}>Load older messages</button> : null}
              {hasLoadedConversation && conversation.length === 0 ? (
                <p className="rounded border border-dashed border-cui-border/80 p-4 text-center text-sm text-cui-muted">
                  No messages yet. Emails you send here stay on this lead{clientId ? ' and its linked account' : ''}.
                </p>
              ) : null}
              {conversation.map((item) => {
                const outbound = (item.direction ?? 'outbound') === 'outbound';
                return (
                  <ConversationMessage key={item.id} messageId={item.id} outbound={outbound} channel={item.channel ?? 'email'} subject={item.subject} body={item.body} metadata={item.metadata}
                    header={<>
                      <span className="font-bold uppercase">{item.channel ?? 'email'} · {messageStatusLabel({ id: item.id, channel: item.channel ?? null, direction: item.direction ?? null, automation_type: item.automation_type ?? null, metadata: item.metadata ?? null })}</span>
                      <span>{prettyDateTime(item.sent_at)}</span>
                    </>}>
                    {outbound && item.channel === 'email' ? <div className="mt-2"><EmailOpenStatus receipt={receiptForMessage(item.metadata, emailReceipts.receipts)}
                      status={typeof item.metadata?.delivery_status === 'string' ? item.metadata.delivery_status : undefined} /></div> : null}
                  </ConversationMessage>
                );
              })}
            </ConversationHistory>
          ) : null}

          <div hidden={tab !== 'assets'}>
            {visitedTabs.has('assets') ? <RecordAssetsPanel target={{ type: 'lead', id: lead.id }} refreshToken={recordRefreshToken} onChanged={onChanged}
              onIntakeRequest={onIntakeRequest ?? (() => setShowIntake(true))} /> : null}
          </div>
          <div hidden={tab !== 'tasks' && tab !== 'notes'}>
            <RecordWorkPanel target={{ type: 'lead', id: lead.id }} name={lead.full_name} section={tab === 'notes' ? 'notes' : 'tasks'}
              refreshToken={recordRefreshToken} onChanged={onChanged} onTaskCount={setOpenTaskCount} />
          </div>
        </div>

        {tab === 'conversation' ? (
          <div className="shrink-0 border-t border-cui-border/60 p-3">
            <MessageComposer defaultCollapsed conversationKey={`lead:${lead.id}`} subject={subjectDraft} body={bodyDraft} onSubjectChange={setSubjectDraft} onBodyChange={setBodyDraft} includeSignaturePreview
              bodyDocument={bodyDocument} onDocumentChange={setBodyDocument}
              emailDesign={salesTemplate?.email_design}
              disabled={scheduleBusy || isSending || isDrafting} sender={<AgentSenderBadge />}
              draftFeedback={error ? <p role="alert" className="text-xs text-cui-danger">{error}</p> : null}
              emailProvider={emailProvider} onEmailProviderChange={setEmailProvider}
              reply={emailProvider === 'gmail' ? <ConversationReplyControl key={`reply:${lead.id}`} target={{ type: 'lead', id: lead.id }}
                value={replyId} disabled={isSending || scheduleBusy || isDrafting} hasDraft={Boolean(bodyDraft.trim())}
                onBusy={setScheduleBusy}
                onChange={(id, subject) => { setReplyId(id); if (subject) setSubjectDraft(subject); sendRequest.current = null; }}
                onDraft={(body) => { setBodyDraft(body); setSalesTemplate(null); sendRequest.current = null; }} /> : null}
              tools={<ConversationAppointment key={`appointment:${lead.id}`} target={{ type: 'lead', id: lead.id }} name={lead.full_name}
                disabled={isSending || scheduleBusy || isDrafting} />}
              bodyPlaceholder={`Email ${lead.email ?? '(no email on file)'} — or type an instruction and use Draft`}
              templates={<SalesTemplatePicker key={`sales:${lead.id}`} conversation={`lead:${lead.id}`}
              appliedTemplate={salesTemplate} onRemove={() => {
                setSubjectDraft(''); setBodyDraft(''); setSalesTemplate(null); sendRequest.current = null;
                setCitedSignals([]); setDraftRequestedDossier(false); setDraftDossierFacts([]);
              }}
              disabled={scheduleBusy || isSending || isDrafting} hasDraft={Boolean(bodyDraft.trim())} onBusy={setScheduleBusy}
              onApply={(draft) => { setSubjectDraft(draft.subject); setBodyDraft(draft.body); setSalesTemplate(draft.template); sendRequest.current = null; }} />}
              draftAction={<>
                <button type="button" onClick={() => void draftWithAi()} disabled={isDrafting || scheduleBusy || isSending}
                  title="Draft a personalized email from this lead's profile data" className={composerDraftClass}>
                  <Sparkles className="h-3.5 w-3.5" />{isDrafting ? 'Drafting…' : 'Draft'}
                </button>
              </>}
              actions={<>
                <button type="button" onClick={() => void sendMessage()}
                  disabled={isSending || scheduleBusy || isDrafting || !bodyDraft.trim() || !lead.email} className={composerSendClass}>
                  <Send className="h-3.5 w-3.5" />{isSending ? 'Sending…' : 'Send'}
                </button>
              </>}
              schedule={<LeadScheduleSend key={`schedule:${lead.id}`} leadId={lead.id} subject={subjectDraft} body={bodyDraft} bodyDocument={bodyDocument}
                  replySelected={Boolean(replyId)}
                  template={salesTemplate} emailProvider={emailProvider} disabled={isSending || isDrafting || !lead.email} onBusy={setScheduleBusy}
                  onScheduled={() => { setBodyDraft(''); setSubjectDraft(''); setSalesTemplate(null); sendRequest.current = null; }} />}
              footer={<>
                <SalesSequences key={`sequences:${lead.id}`} leadId={lead.id} />
              </>}>
            {conversationNotice ? (
              <p role="status" className="mb-2 rounded border border-cui-success/40 bg-cui-success/10 px-2.5 py-1.5 text-xs text-[#2a7a48]">{conversationNotice}</p>
            ) : null}
            <fieldset disabled={scheduleBusy || isSending || isDrafting} className="mt-2 space-y-3">
            <label className="mb-2 block text-xs font-semibold text-cui-muted">Email purpose
              <select value={draftTemplate} onChange={(event) => {
                if (!event.target.value || isOutreachTemplate(event.target.value)) setDraftTemplate(event.target.value);
              }} className="ml-2 max-w-full rounded border border-cui-border px-2 py-1.5 text-sm text-cui-text">
                <option value="">Use saved marketing profile</option>
                {Object.entries(OUTREACH_TEMPLATES).map(([key, template]) => <option key={key} value={key}>{template.label}</option>)}
              </select>
            </label>
            <label className="mb-1 flex items-start gap-2 text-xs text-cui-muted">
              <input type="checkbox" checked={includeDossierInAiDraft}
                onChange={(event) => setIncludeDossierInAiDraft(event.target.checked)} />
              <span>Include current confirmed dossier findings in this AI draft only</span>
            </label>
            <p className="mb-2 text-[11px] text-cui-muted">
              Confirmed business findings and their confirmation date are sent to AI only when selected. Evidence references stay in the CRM. Review every generated fact before sending.
            </p>
            {draftRequestedDossier ? <p role="status" className="mb-2 text-[11px] text-cui-muted">
              {draftDossierFacts.length > 0
                ? `Dossier findings included in the most recent draft: ${draftDossierFacts.join(', ')}`
                : 'No current confirmed dossier findings were available; no dossier content was sent.'}
            </p> : null}
            {citedSignals.length > 0 ? (
              <p className="mb-2 rounded border border-cui-primary/30 bg-cui-primary/5 px-2.5 py-1.5 text-[11px] text-cui-muted">
                <span className="font-semibold text-cui-primary">Draft grounded on:</span> {citedSignals.join(' · ')}
              </p>
            ) : null}
            </fieldset>
            </MessageComposer>
          </div>
        ) : null}
      </aside>
    </div>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-slate-950/40" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] max-h-[90dvh] w-[min(94vw,30rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded border border-cui-border bg-white text-cui-text shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-cui-border px-4 py-3">
          <Dialog.Title className="font-semibold">Edit lead</Dialog.Title>
          <Dialog.Description className="sr-only">Update lead contact details and recorded premium.</Dialog.Description>
          <Dialog.Close asChild>
            <button type="button" disabled={isSavingLead} aria-label="Close lead editor" className="rounded p-1 text-cui-muted hover:bg-cui-light disabled:opacity-60">
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void saveLeadDetails(); }} className="p-4">
          <fieldset disabled={isSavingLead} className="space-y-3">
            <label className="block text-sm font-semibold">Name
              <input type="text" required value={nameDraft} onChange={(event) => setNameDraft(event.target.value)}
                className="mt-1 w-full rounded border border-cui-border px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Phone
              <input type="tel" value={phoneDraft} onChange={(event) => setPhoneDraft(event.target.value)}
                className="mt-1 w-full rounded border border-cui-border px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Email
              <input type="email" value={emailDraft} onChange={(event) => setEmailDraft(event.target.value)}
                className="mt-1 w-full rounded border border-cui-border px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Address
              <input type="text" value={addressDraft} onChange={(event) => setAddressDraft(event.target.value)}
                className="mt-1 w-full rounded border border-cui-border px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Recorded premium ($)
              <input type="number" min="0" step="0.01" value={premiumDraft} onChange={(event) => setPremiumDraft(event.target.value)}
                className="mt-1 w-full rounded border border-cui-border px-3 py-2 font-normal" />
            </label>
            {canAssignLeads && !lead.archived_at && isActiveLeadStatus(lead.status) ? <label className="block text-sm font-semibold">Assigned agent
              <select className="crm-input mt-1" value={assignmentDraft} disabled={assignmentLoading}
                onChange={(event) => setAssignmentDraft(event.target.value)}>
                <option value="">{assignmentLoading ? 'Loading agents...' : 'Keep unassigned'}</option>
                {assignmentBaseline && !assignmentMembers.some((member) => member.user_id === assignmentBaseline)
                  ? <option value={assignmentBaseline}>Current agent (inactive)</option> : null}
                {assignmentMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.team_name || member.email}</option>)}
              </select>
            </label> : null}
            {editError ? <p role="alert" className="text-sm text-cui-danger">{editError}</p> : null}
            <div className="flex justify-end gap-2 pt-1">
              <Dialog.Close asChild>
                <button type="button" className="rounded border border-cui-border px-3 py-2 text-sm font-semibold">Cancel</button>
              </Dialog.Close>
              <button type="submit" className="rounded bg-cui-primary px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
                {isSavingLead ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </fieldset>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
    {showIntake ? <IntakeRequestDialog target={{ type: 'lead', id: lead.id }}
      onClose={() => setShowIntake(false)} onReviewed={onChanged} /> : null}
    </Dialog.Root>
  );
}
