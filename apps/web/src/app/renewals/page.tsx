"use client";

import React, { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import SectionLayout from '../../components/crm/SectionLayout';
import CarrierPortalLink from '../../components/crm/CarrierPortalLink';
import { isRenewalReviewStatus } from '../../lib/renewal-review';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';

type RenewalWindow = '30' | '60' | '90' | 'overdue';
type RenewalReviewStatus = 'in_review' | 'remarketing' | 'retained' | 'renewed' | 'non_renewed' | 'cancelled';

interface RenewalEvent {
  id: string;
  actor_id: string | null;
  event_type: string;
  from_status: string | null;
  to_status: string;
  snapshot: Record<string, unknown>;
  created_at: string;
}

interface RenewalReview {
  id: string;
  policy_id: string;
  account_id: string;
  renewal_term: string;
  status: RenewalReviewStatus;
  assigned_to: string | null;
  assigned_email: string | null;
  notes: string | null;
  follow_up_date: string | null;
  next_policy_id: string | null;
  version: number;
  events: RenewalEvent[];
}

interface RenewalPolicy {
  id: string;
  client_id: string;
  account_id: string;
  insured_name: string;
  carrier: string;
  line_of_business: string;
  premium: number | null;
  renewal_date: string | null;
  renewal_on: string;
  expiration_date: string | null;
  status: string;
  review: RenewalReview | null;
}

interface RenewalsResponse {
  window: RenewalWindow;
  counts: Record<RenewalWindow, number>;
  items: RenewalPolicy[];
}

interface PolicyOption {
  id: string;
  prior_policy_id: string | null;
  policy_number: string | null;
  insured_name: string;
}

interface AgencyMember {
  user_id: string;
  email: string;
  active: boolean;
}

interface ReviewFormState {
  policy: RenewalPolicy;
  reviewId: string | null;
  version: number | null;
  status: RenewalReviewStatus;
  assignedTo: string;
  notes: string;
  followUpDate: string;
  nextPolicyId: string;
}

const windows: Array<{ value: RenewalWindow; label: string }> = [
  { value: '30', label: '30 Days' },
  { value: '60', label: '60 Days' },
  { value: '90', label: '90 Days' },
  { value: 'overdue', label: 'Overdue' },
];

const reviewStatuses: Array<{ value: RenewalReviewStatus; label: string }> = [
  { value: 'in_review', label: 'In review' },
  { value: 'remarketing', label: 'Remarketing' },
  { value: 'retained', label: 'Retained' },
  { value: 'renewed', label: 'Renewed' },
  { value: 'non_renewed', label: 'Non-renewed' },
  { value: 'cancelled', label: 'Cancelled' },
];

function statusLabel(status: string): string {
  return reviewStatuses.find((item) => item.value === status)?.label ?? status;
}

export default function RenewalsPage(): JSX.Element {
  const [selectedWindow, setSelectedWindow] = useState<RenewalWindow>('30');
  const [renewals, setRenewals] = useState<RenewalPolicy[]>([]);
  const [counts, setCounts] = useState<Record<RenewalWindow, number>>({
    '30': 0,
    '60': 0,
    '90': 0,
    overdue: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadVersion = useRef(0);
  const [reviewForm, setReviewForm] = useState<ReviewFormState | null>(null);
  const [reviewDirty, setReviewDirty] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewOptionsFailed, setReviewOptionsFailed] = useState(false);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [policyOptions, setPolicyOptions] = useState<PolicyOption[]>([]);
  const [agencyMembers, setAgencyMembers] = useState<AgencyMember[]>([]);
  const [historyPolicyId, setHistoryPolicyId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const reviewPolicyId = useRef<string | null>(null);
  const windowTrigger = useRef<HTMLButtonElement | null>(null);
  const { confirmDiscard, markSaved } = useUnsavedChanges(Boolean(reviewForm) && reviewDirty);
  const closeReview = (): void => {
    if (!isSaving && confirmDiscard()) {
      setReviewForm(null);
      setReviewDirty(false);
      setReviewError(null);
      setReviewOptionsFailed(false);
    }
  };

  const fetchRenewals = async (window: RenewalWindow): Promise<void> => {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/renewals?window=${window}`, { cache: 'no-store' });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({ message: 'Renewals could not be loaded. Try again.' }))) as { message?: string };
        throw new Error(payload.message ?? 'Renewals could not be loaded. Try again.');
      }
      const data = (await res.json()) as RenewalsResponse;
      if (version === loadVersion.current) {
        setRenewals(data.items ?? []);
        setCounts(data.counts);
      }
    } catch (failure) {
      if (version === loadVersion.current) setLoadError(failure instanceof Error ? failure.message : 'Renewals could not be loaded. Try again.');
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  useEffect(() => {
    void fetchRenewals(selectedWindow);
    return () => { loadVersion.current++; };
  }, [selectedWindow]);

  const loadReviewOptions = async (policy: RenewalPolicy): Promise<void> => {
    setIsLoadingOptions(true);
    setReviewError(null);
    setReviewOptionsFailed(false);
    try {
      const [policyResponse, assignmentResponse] = await Promise.all([
        fetch(`/api/policies?account_id=${policy.client_id}`, { cache: 'no-store' }),
        fetch(`/api/agency/assignment?record_type=client&record_id=${policy.client_id}`, { cache: 'no-store' }),
      ]);
      if (!policyResponse.ok) {
        setReviewError('Account policies could not be loaded. Retry to load renewal options.');
        setReviewOptionsFailed(true);
        return;
      }
      const policyData = (await policyResponse.json()) as PolicyOption[];
      if (!assignmentResponse.ok) {
        setReviewError('Renewal owners could not be loaded. Retry to load owner options.');
        setReviewOptionsFailed(true);
        return;
      }
      const assignmentData = (await assignmentResponse.json()) as { members?: AgencyMember[] } | null;
      setPolicyOptions(policyData.filter((item) => item.prior_policy_id === policy.id));
      setAgencyMembers((assignmentData?.members ?? []).filter((member) => member.active));
    } catch {
      setReviewError('Renewal options could not be loaded. Check your connection and retry.');
      setReviewOptionsFailed(true);
    } finally {
      setIsLoadingOptions(false);
    }
  };

  const openReview = async (policy: RenewalPolicy): Promise<void> => {
    const review = policy.review;
    setReviewForm({
      policy,
      reviewId: review?.id ?? null,
      version: review?.version ?? null,
      status: review?.status ?? 'in_review',
      assignedTo: review?.assigned_to ?? '',
      notes: review?.notes ?? '',
      followUpDate: review?.follow_up_date ?? '',
      nextPolicyId: review?.next_policy_id ?? '',
    });
    setReviewDirty(false);
    await loadReviewOptions(policy);
  };

  const saveReview = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!reviewForm) return;
    setIsSaving(true);
    setReviewError(null);
    setReviewOptionsFailed(false);
    const isNew = reviewForm.reviewId === null;
    const payload = {
      ...(isNew
        ? { policy_id: reviewForm.policy.id, renewal_term: reviewForm.policy.renewal_on }
        : { id: reviewForm.reviewId, version: reviewForm.version }),
      status: reviewForm.status,
      assigned_to: reviewForm.assignedTo || null,
      notes: reviewForm.notes,
      follow_up_date: reviewForm.followUpDate || null,
      next_policy_id: reviewForm.status === 'renewed' ? reviewForm.nextPolicyId || null : null,
    };
    try {
    const res = await fetch('/api/renewals/reviews', {
      method: isNew ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const response = (await res.json().catch(() => ({ message: 'Renewal review could not be saved.' }))) as { message?: string };
      setReviewError(response.message ?? 'Renewal review could not be saved.');
      return;
    }
    markSaved();
    setReviewDirty(false);
    await fetchRenewals(selectedWindow);
    setReviewForm(null);
    } catch {
      setReviewError('Renewal review could not be confirmed. Retry this form.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SectionLayout title="Renewals">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-cui-muted">Review active policy terms, assign an owner and record the outcome.</p>
        <div className="flex flex-wrap gap-2">
          {windows.map((window) => (
            <button
              key={window.value}
              type="button"
              ref={selectedWindow === window.value ? windowTrigger : undefined}
              onClick={() => setSelectedWindow(window.value)}
              className={`rounded border px-3 py-2 text-sm font-semibold ${
                selectedWindow === window.value
                  ? 'border-cui-primary-hover bg-cui-primary-strong text-white'
                  : 'border-cui-border bg-white text-cui-muted hover:bg-cui-light'
              }`}
            >
              {window.label}{!loading ? ` (${counts[window.value] ?? 0})` : ''}
            </button>
          ))}
        </div>
      </div>

      <p className="mb-3 text-xs text-cui-muted">Link the issued next term when marking a policy renewed.</p>
      {loadError ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
        {loadError} <button type="button" className="underline" onClick={() => void fetchRenewals(selectedWindow)}>Retry</button>
      </div> : null}

      {renewals.length > 0 ? <p className="mb-2 text-xs text-cui-muted sm:hidden">Swipe horizontally to see more renewal details and actions.</p> : null}
        <div role="region" aria-label="Renewals table; scroll horizontally for details and actions" tabIndex={0} className="overflow-x-auto rounded-lg border border-cui-border bg-white shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary">
            <table className="w-full text-left text-sm" aria-busy={loading}>
              <thead className="bg-cui-light text-cui-muted">
                <tr>
                  <th className="px-3 py-2">Insured</th>
                  <th className="px-3 py-2">Carrier</th>
                  <th className="px-3 py-2">LOB</th>
                  <th className="px-3 py-2">Premium</th>
                  <th className="px-3 py-2">Renewal / Expiration</th>
                  <th className="px-3 py-2">Outcome</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? <tr><td colSpan={7} className="h-24 px-3 py-4"><span role="status" className="sr-only">Loading renewals</span></td></tr>
                  : loadError ? null : renewals.length === 0 ? <tr><td colSpan={7} className="p-4 text-sm text-cui-muted">No renewals found for this window.</td></tr> : renewals.map((policy) => (
                  <React.Fragment key={policy.id}>
                    <tr className="border-t border-cui-light">
                      <td className="px-3 py-2 font-semibold text-cui-primary-strong">{policy.insured_name}</td>
                      <td className="px-3 py-2"><CarrierPortalLink carrier={policy.carrier} line={policy.line_of_business} /></td>
                      <td className="px-3 py-2">{policy.line_of_business}</td>
                      <td className="px-3 py-2">{policy.premium === null ? '--' : `$${policy.premium.toLocaleString()}`}</td>
                      <td className="px-3 py-2">{policy.renewal_on}</td>
                      <td className="px-3 py-2">{policy.review ? statusLabel(policy.review.status) : 'Not started'}</td>
                      <td className="px-3 py-2 text-xs">
                        <a className="mr-3 font-semibold text-cui-primary-strong hover:underline" href={`/clients/${policy.client_id}?tab=policies`}>
                          Account
                        </a>
                        <button type="button" className="mr-3 font-semibold text-cui-primary-strong hover:underline" ref={(element) => {
                          if (reviewPolicyId.current === policy.id) reviewTrigger.current = element;
                        }} onClick={(event) => {
                          reviewPolicyId.current = policy.id;
                          reviewTrigger.current = event.currentTarget;
                          void openReview(policy);
                        }}>
                          {policy.review ? 'Update review' : 'Start review'}
                        </button>
                        {policy.review ? (
                          <button
                            type="button"
                            className="font-semibold text-cui-primary-strong hover:underline"
                            onClick={() => setHistoryPolicyId(historyPolicyId === policy.id ? null : policy.id)}
                          >
                            History ({policy.review.events.length})
                          </button>
                        ) : null}
                      </td>
                    </tr>
                    {historyPolicyId === policy.id && policy.review ? (
                      <tr className="border-t border-cui-light bg-cui-light">
                        <td colSpan={7} className="px-4 py-3">
                          <ol className="space-y-2">
                            {policy.review.events.map((event) => (
                              <li key={event.id} className="text-xs text-cui-muted">
                                <span className="font-semibold">{event.event_type.replaceAll('_', ' ')}</span>
                                {event.from_status ? `: ${statusLabel(event.from_status)} to ${statusLabel(event.to_status)}` : `: ${statusLabel(event.to_status)}`}
                                {' - '}{new Date(event.created_at).toLocaleString()}
                                {typeof event.snapshot.notes === 'string' ? ` - ${event.snapshot.notes}` : ''}
                              </li>
                            ))}
                          </ol>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
        </div>

      {reviewForm ? (
        <Dialog.Root open onOpenChange={(open) => { if (!open) closeReview(); }}>
          <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
          <Dialog.Content aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-40 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl"
            onCloseAutoFocus={(event) => {
              const target = reviewTrigger.current?.isConnected ? reviewTrigger.current : windowTrigger.current;
              if (target?.isConnected) { event.preventDefault(); target.focus(); }
            }}>
            <div className="mb-1 flex items-center justify-between gap-3">
              <Dialog.Title className="text-lg font-bold text-cui-text">Renewal review</Dialog.Title>
              <button type="button" aria-label="Close renewal review" disabled={isSaving} onClick={closeReview} className="rounded px-2 py-1 text-cui-muted hover:bg-cui-light disabled:opacity-60">×</button>
            </div>
            <p className="mb-3 text-xs text-cui-muted">{reviewForm.policy.insured_name} - {reviewForm.policy.renewal_on}</p>
            {isLoadingOptions ? <p role="status" className="mb-2 text-sm text-cui-muted">Loading renewal options...</p> : null}
            {reviewError ? <div role="alert" className="mb-2 text-sm text-rose-700">{reviewError} {reviewOptionsFailed ? <button type="button" className="underline" disabled={isLoadingOptions || isSaving} onClick={() => void loadReviewOptions(reviewForm.policy)}>Retry options</button> : null}</div> : null}
            <form onChangeCapture={() => setReviewDirty(true)} onSubmit={saveReview} className="space-y-3">
              <fieldset disabled={isSaving} className="space-y-3">
              <label className="block text-xs text-cui-muted">
                Outcome
                <select
                  disabled={isLoadingOptions}
                  required
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={reviewForm.status}
                  onChange={(event) => setReviewForm((previous) => {
                    if (!previous || !isRenewalReviewStatus(event.target.value)) return previous;
                    return { ...previous, status: event.target.value };
                  })}
                >
                  {reviewStatuses.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                </select>
              </label>
              <label className="block text-xs text-cui-muted">
                Owner
                <select
                  disabled={isLoadingOptions}
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={reviewForm.assignedTo}
                  onChange={(event) => setReviewForm((previous) => previous ? { ...previous, assignedTo: event.target.value } : previous)}
                >
                  <option value="">Assign to me</option>
                  {reviewForm.policy.review?.assigned_to && !agencyMembers.some((member) => member.user_id === reviewForm.policy.review?.assigned_to)
                    ? <option value={reviewForm.policy.review.assigned_to}>{reviewForm.policy.review.assigned_email ?? 'Inactive member'}</option>
                    : null}
                  {agencyMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.email}</option>)}
                </select>
              </label>
              {reviewForm.status === 'renewed' ? (
                <label className="block text-xs text-cui-muted">
                  Linked issued next term
                  <select
                    required disabled={isLoadingOptions}
                    className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                    value={reviewForm.nextPolicyId}
                    onChange={(event) => setReviewForm((previous) => previous ? { ...previous, nextPolicyId: event.target.value } : previous)}
                  >
                    <option value="">Select the issued renewal policy</option>
                    {policyOptions.map((policy) => (
                      <option key={policy.id} value={policy.id}>{policy.policy_number || policy.id} - {policy.insured_name}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="block text-xs text-cui-muted">
                Follow-up date (optional)
                <input
                  type="date"
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={reviewForm.followUpDate}
                  onChange={(event) => setReviewForm((previous) => previous ? { ...previous, followUpDate: event.target.value } : previous)}
                />
              </label>
              <label className="block text-xs text-cui-muted">
                Review notes
                <textarea
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={reviewForm.notes}
                  onChange={(event) => setReviewForm((previous) => previous ? { ...previous, notes: event.target.value } : previous)}
                />
              </label>
              </fieldset>
              <button
                type="submit"
                disabled={isSaving || isLoadingOptions}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isSaving ? 'Saving review...' : 'Save review'}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={closeReview}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
            </form>
          </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </SectionLayout>
  );
}
