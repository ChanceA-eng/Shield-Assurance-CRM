'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import SectionLayout from '../../components/crm/SectionLayout';
import { workspacePages } from '../../lib/workspace-fetch';
import Link from 'next/link';
import AccountPolicyIntake from '../../components/crm/AccountPolicyIntake';
import PolicyCoverageEvidence from '../../components/crm/PolicyCoverageEvidence';
import QuoteDocumentIntake from '../../components/crm/QuoteDocumentIntake';
import NewAccountIntakeForm from '../../components/crm/NewAccountIntakeForm';
import { INTAKE_DETAIL_FIELDS, INTAKE_FIELDS, type IntakeField, type LocalIntakeDocument, type ReviewedIntakeFields } from '../../lib/policy-document-intake';
import type { QuoteIntakeSource } from '../../lib/quote-intake-result';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { saveReviewedIntakeDocuments } from '../../lib/account-document-client';
import { policyConfirmation } from '../../lib/policy-confirmation';
import { useUnsavedChanges, useWorkspaceNavigation } from '../../context/WorkspaceNavigationContext';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import StaffRecordList from '../../components/crm/StaffRecordList';
import CarrierPortalLink from '../../components/crm/CarrierPortalLink';
import { StaffPolicyInbox } from '../../components/crm/StaffPolicyRequests';
import * as Dialog from '@radix-ui/react-dialog';

interface Policy {
	id: string;
	client_id: string;
	insured_name: string;
	carrier: string;
	line_of_business: string;
	premium: number;
	policy_number?: string | null;
	effective_date: string;
	renewal_date: string;
	status: string;
}

interface NewPolicyForm {
	account_id: string;
	lead_id: string;
	insured_name: string;
	phone: string;
	email: string;
	address: string;
	source: string;
	carrier: string;
	line_of_business: string;
	premium: string;
	policy_number: string;
	effective_date: string;
	renewal_date: string;
	email_consent: boolean;
	sms_consent: boolean;
	status: 'issued';
	carrier_confirmed: boolean;
	quote_id?: string | null;
	quote_version?: string | null;
	prior_policy_id?: string | null;
	insured_asset_ids?: string[];
}

interface InsuredAssetChoice { id: string; title: string; asset_type: string; value: string | null; metadata: Record<string, unknown> }
const policyIntakeProcessed = (): void => {};
const policyDetailPrompts: Record<string, Partial<Record<typeof INTAKE_DETAIL_FIELDS[number], string>>> = {
	Auto: { vehicles: 'Year, make, model and VIN for each vehicle', drivers: 'Listed drivers',
		coverage_limits: 'Liability, medical payments, uninsured motorist and vehicle coverage limits',
		deductibles: 'Collision and comprehensive deductibles for each vehicle', additional_details: 'Other coverage and conditions' },
	Home: { properties: 'Property address and dwelling details',
		coverage_limits: 'Coverage A-F and other property or liability limits',
		deductibles: 'All perils, wind / hail and other deductibles', additional_details: 'Other coverage and conditions' },
	Commercial: { properties: 'Insured locations and property',
		coverage_limits: 'Liability, building, business property and business income limits',
		deductibles: 'Deductibles for each coverage', additional_details: 'Business operations, exclusions and other conditions' },
};

export default function PoliciesPage(): JSX.Element {
	if (useStaffWorkspace() !== 'full') return <Suspense fallback={null}><RestrictedPolicies /></Suspense>;
	return <Suspense fallback={null}><PoliciesContent /></Suspense>;
}

function RestrictedPolicies(): JSX.Element {
	const searchParams = useSearchParams();
	if (!['account_id', 'lead_id', 'quote_id', 'renew_from_id', 'rewrite_from_id'].some((key) => searchParams.has(key))) {
		return <StaffRecordList kind="policies" />;
	}
	return <SectionLayout title="Record policy">
		<div role="alert" className="rounded-lg border border-cui-border bg-cui-panel p-4">
			<p>Recording, renewing, or rewriting a policy is not available in your current workspace.</p>
			<p className="mt-2">Ask an authorized colleague to complete this policy.</p>
			<Link href="/policies" className="crm-button mt-3 inline-flex">View policies</Link>
		</div>
	</SectionLayout>;
}

function PoliciesContent(): JSX.Element {
	const searchParams = useSearchParams();
	const requestedAccount = searchParams.get('account_id');
	const requestedLead = searchParams.get('lead_id');
	const requestedQuote = searchParams.get('quote_id');
	const requestedRenewal = searchParams.get('renew_from_id');
	const requestedRewrite = searchParams.get('rewrite_from_id');
	// Opened from a profile/quote/renewal: show only that record's form, not the whole register.
	const recordMode = Boolean(requestedAccount);
	const { back } = useWorkspaceNavigation();
	const [confirmation, setConfirmation] = useState({ confirmed_on: '', reference: '', file_id: '', attested: false });
	const [quoteTerms, setQuoteTerms] = useState<{ limits: string; deductibles: string } | null>(null);
	const [renewalTerms, setRenewalTerms] = useState<{ policyNumber: string; expirationDate: string } | null>(null);
	const [insuredAssets, setInsuredAssets] = useState<InsuredAssetChoice[]>([]);
	const [selectedInsuredAssetIds, setSelectedInsuredAssetIds] = useState<string[]>([]);
	const [loadingInsuredAssets, setLoadingInsuredAssets] = useState(false);
	const [insuredAssetError, setInsuredAssetError] = useState('');
	const [insuredAssetRefresh, setInsuredAssetRefresh] = useState(0);
	const [prefilling, setPrefilling] = useState(false);
	const [accounts, setAccounts] = useState<Array<{ id: string; full_name: string; email?: string | null; phone?: string | null; producer_label?: string | null }>>([]);
	const [leads, setLeads] = useState<Array<{ id: string; full_name: string; email?: string | null }>>([]);
	const [accountSearch, setAccountSearch] = useState('');
	const [leadSearch, setLeadSearch] = useState('');
	const [requestId, setRequestId] = useState('');
	const [warning, setWarning] = useState<string | null>(null);
	const [policies, setPolicies] = useState<Policy[]>([]);
	const [loading, setLoading] = useState(!recordMode);
	const [policiesLoadError, setPoliciesLoadError] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [showNewPolicy, setShowNewPolicy] = useState(false);
	const [creatingAccount, setCreatingAccount] = useState(false);
	const [intakeDocuments, setIntakeDocuments] = useState<LocalIntakeDocument[]>([]);
	const [intakeFields, setIntakeFields] = useState<ReviewedIntakeFields>({});
	const [policyReview, setPolicyReview] = useState<{ source: QuoteIntakeSource; fileId: string; jobId: string; index: number; accountId: string } | null>(null);
	const [intakeMode, setIntakeMode] = useState<'upload' | 'manual' | null>(null);
	const [reviewAttested, setReviewAttested] = useState(false);
	const uploadedIntakeDocuments = useRef(new Map<string, string>());
	const [uploadingEvidence, setUploadingEvidence] = useState(false);
	const [isCreating, setIsCreating] = useState(false);
	const [isSavingEdit, setIsSavingEdit] = useState(false);
	const [editingPolicy, setEditingPolicy] = useState<Policy | null>(null);
	const [editError, setEditError] = useState<string | null>(null);
	const editTrigger = useRef<HTMLButtonElement | null>(null);
	const [policyDirty, setPolicyDirty] = useState(false);
	const { confirmDiscard, markSaved } = useUnsavedChanges((showNewPolicy || Boolean(editingPolicy)) && (policyDirty || intakeDocuments.length > 0));
	const closePolicyEditor = (): void => {
		if (!isSavingEdit && confirmDiscard()) { setEditingPolicy(null); setPolicyDirty(false); setEditError(null); }
	};
	const [newPolicy, setNewPolicy] = useState<NewPolicyForm>({
		account_id: '',
		lead_id: '',
		insured_name: '',
		phone: '',
		email: '',
		address: '',
		source: 'Policy Issuance',
		carrier: '',
		line_of_business: '',
		premium: '',
		policy_number: '',
		effective_date: '',
		renewal_date: '',
		email_consent: false,
		sms_consent: false,
		status: 'issued',
		carrier_confirmed: false,
		prior_policy_id: null,
	});

	const fetchPolicies = async (): Promise<void> => {
		setLoading(true);
		setPoliciesLoadError(false);
		setError(null);

		try {
			setPolicies(await workspacePages<Policy>('/api/policies?scope=register', 100, 'page'));
		} catch (failure) {
			setPoliciesLoadError(true);
			setError(failure instanceof Error ? failure.message : 'Policies could not be loaded. Refresh the page to try again.');
		} finally { setLoading(false); }
	};

	useEffect(() => {
		if (!recordMode) void fetchPolicies();
	}, [recordMode]);

	useEffect(() => {
		if (!requestedAccount) return;
		const controller = new AbortController();
		setPrefilling(true);
		setError(null);
		const params = new URLSearchParams({ account_id: requestedAccount });
		if (requestedLead) params.set('lead_id', requestedLead);
		if (requestedQuote) params.set('quote_id', requestedQuote);
		if (requestedRenewal) params.set('renew_from_id', requestedRenewal);
		if (requestedRewrite) params.set('rewrite_from_id', requestedRewrite);
		void fetch(`/api/policies/prefill?${params}`, { signal: controller.signal, cache: 'no-store' })
			.then(async (response) => {
				const payload = await response.json() as {
					message?: string; account_id: string; account_name: string; lead_id: string | null;
					insured_name: string; phone: string; email: string; address: string; line_of_business: string;
					quote_id?: string; quote_version?: string; carrier?: string; premium?: number | string;
					effective_date?: string | null; expiration_date?: string | null; limits?: string; deductibles?: string;
					prior_policy_id?: string; prior_policy_number?: string | null; prior_expiration_date?: string | null;
					source?: string; sub_type?: string | null;
				};
				if (!response.ok) throw new Error(payload.message || 'Policy prefill failed.');
				if (controller.signal.aborted) return;
				setNewPolicy((previous) => ({ ...previous, account_id: payload.account_id, lead_id: payload.lead_id ?? '',
					insured_name: payload.insured_name, phone: payload.phone, email: payload.email, address: payload.address,
					line_of_business: payload.quote_id || payload.prior_policy_id ? payload.line_of_business : ['Auto', 'Home', 'Life', 'Commercial'].includes(payload.line_of_business) ? payload.line_of_business : '',
					carrier: payload.carrier ?? '', premium: payload.premium === undefined ? '' : String(payload.premium),
					policy_number: '', effective_date: requestedRenewal || requestedRewrite ? '' : payload.effective_date ?? '',
					renewal_date: requestedRenewal || requestedRewrite ? '' : payload.expiration_date ?? '',
					quote_id: payload.quote_id ?? null, quote_version: payload.quote_version ?? null,
					prior_policy_id: payload.prior_policy_id ?? null,
					source: requestedRewrite ? 'Rewrite' : requestedRenewal ? 'Renewal' : 'Policy Issuance', email_consent: false, sms_consent: false, status: 'issued', carrier_confirmed: false }));
				setConfirmation({ confirmed_on: '', reference: '', file_id: '', attested: false });
				setAccountSearch(payload.account_name);
				setQuoteTerms(payload.quote_id ? { limits: payload.limits ?? '', deductibles: payload.deductibles ?? '' } : null);
				setRenewalTerms(payload.prior_policy_id ? { policyNumber: payload.prior_policy_number ?? 'Previous term',
					expirationDate: payload.prior_expiration_date ?? '' } : null);
				setRequestId(crypto.randomUUID());
				setIntakeDocuments([]); setIntakeFields({}); setPolicyReview(null); setIntakeMode(null); setReviewAttested(false); uploadedIntakeDocuments.current.clear(); setCreatingAccount(false);
				setShowNewPolicy(true);
			}).catch((failure: unknown) => {
				if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Policy prefill failed.');
			}).finally(() => { if (!controller.signal.aborted) setPrefilling(false); });
		return () => controller.abort();
	}, [requestedAccount, requestedLead, requestedQuote, requestedRenewal, requestedRewrite]);

	useEffect(() => {
		if (!showNewPolicy) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			void fetch(`/api/clients?q=${encodeURIComponent(accountSearch)}`, { signal: controller.signal })
				.then(async (res) => {
					if (!res.ok) throw new Error('Could not load accounts. Search and retry.');
					setAccounts(await res.json() as typeof accounts);
				}).catch((failure: unknown) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Account lookup failed.'); });
		}, 200);
		return () => { window.clearTimeout(timer); controller.abort(); };
	}, [showNewPolicy, accountSearch]);

	useEffect(() => {
		setLeads([]);
		if (!showNewPolicy || !newPolicy.account_id) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			void fetch(`/api/policies/identity?account_id=${newPolicy.account_id}&q=${encodeURIComponent(leadSearch)}`, { signal: controller.signal })
				.then(async (res) => {
					if (!res.ok) throw new Error('Could not load eligible leads. Retry before completing a lead.');
					setLeads(await res.json() as typeof leads);
				}).catch((failure: unknown) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Lead lookup failed.'); });
		}, 200);
		return () => { window.clearTimeout(timer); controller.abort(); };
	}, [showNewPolicy, newPolicy.account_id, leadSearch]);

	useEffect(() => {
		if (!showNewPolicy || !newPolicy.account_id) { setInsuredAssets([]); setSelectedInsuredAssetIds([]); setInsuredAssetError(''); return; }
		const controller = new AbortController();
		setLoadingInsuredAssets(true);
		setInsuredAssetError('');
		void workspacePages<InsuredAssetChoice>(`/api/policies/insured-assets?account_id=${encodeURIComponent(newPolicy.account_id)}`, 100, 'page')
			.then((result) => { if (!controller.signal.aborted) setInsuredAssets(result); })
			.catch((failure: unknown) => { if (!controller.signal.aborted) setInsuredAssetError(failure instanceof Error ? failure.message : 'Account assets could not be loaded.'); })
			.finally(() => { if (!controller.signal.aborted) setLoadingInsuredAssets(false); });
		return () => controller.abort();
	}, [showNewPolicy, newPolicy.account_id, insuredAssetRefresh]);

	const handleCreatePolicy = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
		e.preventDefault();
		if (isCreating) return;
		if (loadingInsuredAssets || insuredAssetError) {
			setError('Load the account asset list before recording this policy.');
			return;
		}
		if (!newPolicy.carrier_confirmed) {
			setError('Confirm carrier binding or issuance before saving this policy.');
			return;
		}
		if (policyReview && (!reviewAttested || policyReview.accountId !== newPolicy.account_id)) {
			setError('Review the original policy and confirm it belongs to the selected account.');
			return;
		}
		setIsCreating(true);
		setError(null);

		let policySaved = false;
		try {
		if (intakeDocuments.length) await saveReviewedIntakeDocuments(newPolicy.account_id, intakeDocuments, intakeFields, uploadedIntakeDocuments.current);
		const res = await fetch('/api/policies', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				...newPolicy,
				insured_asset_ids: selectedInsuredAssetIds,
				confirmation: policyConfirmation(confirmation),
				reviewed_details: Object.fromEntries(INTAKE_DETAIL_FIELDS.flatMap((field) =>
					intakeFields[field]?.trim() ? [[field, intakeFields[field]]] : [])),
				request_id: requestId,
				lead_id: newPolicy.lead_id || null,
				policyNumber: newPolicy.policy_number,
			}),
		});

		if (!res.ok) {
			const payload = (await res.json().catch(() => ({ message: 'Policy could not be created. Please try again.' }))) as { message?: string };
			setError(payload.message ?? 'Policy could not be created. Please try again.');
			setIsCreating(false);
			return;
		}

		const saved = await res.json() as { id: string; warnings?: string[] };
		policySaved = true;
		if (policyReview) {
			await workspaceFetch(`/api/placement-documents?account_id=${newPolicy.account_id}&type=policy&id=${saved.id}`, {
				method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: policyReview.fileId }),
			});
			await workspaceFetch(`/api/clients/${newPolicy.account_id}/quote-intake`, {
				method: 'PATCH', headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'reviewed', id: policyReview.jobId, source_index: policyReview.index, record_id: saved.id }),
			});
		}
		setConfirmation({ confirmed_on: '', reference: '', file_id: '', attested: false });
		setWarning(saved.warnings?.join(' ') || null);
		setShowNewPolicy(false);
		setPolicyReview(null); setIntakeMode(null); setReviewAttested(false);
		setPolicyDirty(false);
		setQuoteTerms(null);
		setRenewalTerms(null);
		setSelectedInsuredAssetIds([]);
		setIsCreating(false);
		setNewPolicy({
			account_id: '',
			lead_id: '',
			insured_name: '',
			phone: '',
			email: '',
			address: '',
			source: 'Policy Issuance',
			carrier: '',
			line_of_business: '',
			premium: '',
			policy_number: '',
			effective_date: '',
			renewal_date: '',
			email_consent: false,
			sms_consent: false,
			status: 'issued',
			carrier_confirmed: false,
			prior_policy_id: null,
		});
		if (recordMode) {
			markSaved();
			if (!saved.warnings?.length) back();
		} else await fetchPolicies();
		} catch (failure) {
			const detail = failure instanceof Error ? failure.message : 'The operation could not be confirmed.';
			setError(policySaved
				? `The policy was saved, but its document review could not be completed. ${detail} Retry without changing the saved policy details to finish without creating a duplicate.`
				: `${detail} Retry this form; the issuance ID prevents duplicate creation.`);
		} finally {
			setIsCreating(false);
		}
	};

	const handleUpdatePolicy = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
		e.preventDefault();
		if (!editingPolicy) return;
		setIsSavingEdit(true);
		setEditError(null);

		try {
		const res = await fetch('/api/policies', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				id: editingPolicy.id,
				insured_name: editingPolicy.insured_name,
				carrier: editingPolicy.carrier,
				line_of_business: editingPolicy.line_of_business,
				premium: editingPolicy.premium,
				policy_number: editingPolicy.policy_number || null,
				policyNumber: editingPolicy.policy_number || null,
				effective_date: editingPolicy.effective_date,
				renewal_date: editingPolicy.renewal_date,
				status: editingPolicy.status,
			}),
		});

		if (!res.ok) {
			const payload = (await res.json().catch(() => ({ message: 'Policy could not be updated. Please try again.' }))) as { message?: string };
			setEditError(payload.message ?? 'Policy could not be updated. Please try again.');
			setIsSavingEdit(false);
			return;
		}

		const saved = await res.json() as { warnings?: string[] };
		setWarning(saved.warnings?.join(' ') || null);
		markSaved();
		setIsSavingEdit(false);
		setEditingPolicy(null);
		setPolicyDirty(false);
		await fetchPolicies();
		} catch {
			setEditError('Policy update could not be confirmed. Retry the update.');
		} finally {
			setIsSavingEdit(false);
		}
	};

	const handleRemovePolicy = async (id: string): Promise<void> => {
		const confirmed = window.confirm('Remove this policy? This action cannot be undone.');
		if (!confirmed) return;

		const res = await fetch('/api/policies', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id }),
		});

		if (!res.ok) {
			const payload = (await res.json().catch(() => ({ message: 'Policy could not be removed. Please try again.' }))) as { message?: string };
			setError(payload.message ?? 'Policy could not be removed. Please try again.');
			return;
		}

		await fetchPolicies();
	};

	return (
		<SectionLayout title={recordMode ? 'Record policy' : 'Policies'}>
			{!recordMode ? <StaffPolicyInbox /> : null}
			{recordMode ? <button type="button" onClick={back} className="mb-3 text-sm font-semibold text-cui-primary hover:underline">Back</button> : <>
			<div className="mb-3 flex gap-4 text-sm font-semibold text-cui-primary">
				<Link className="underline" href="/policies/rewrites">Rewrite workspace</Link>
				<Link className="underline" href="/policies/transactions">Policy record history</Link>
			</div>
			<div className="mb-4 flex items-center justify-between">
				<p className="text-sm text-cui-muted">Choose an existing account to continue.</p>
				<button
					type="button"
					disabled={prefilling}
					onClick={() => { setRequestId(crypto.randomUUID()); setWarning(null); setError(null);
						setConfirmation({ confirmed_on: '', reference: '', file_id: '', attested: false });
						setQuoteTerms(null); setRenewalTerms(null); setSelectedInsuredAssetIds([]);
						setIntakeDocuments([]); setIntakeFields({}); setPolicyReview(null); setIntakeMode(null); setReviewAttested(false); uploadedIntakeDocuments.current.clear(); setCreatingAccount(false);
						setNewPolicy((previous) => ({ ...previous, carrier_confirmed: false, prior_policy_id: null, quote_id: null, quote_version: null, source: 'Policy Issuance' })); setShowNewPolicy(true); }}
					className="rounded-lg border border-cui-primary-hover bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover"
				>
					+ New Policy
				</button>
			</div>
			</>}

			{error ? <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cui-danger/30 bg-cui-danger/5 px-3 py-2 text-sm text-cui-danger">
				<span>{error}</span>
				{policiesLoadError && !recordMode ? <button type="button" disabled={loading} onClick={() => void fetchPolicies()} className="font-semibold underline">Retry policies</button> : null}
			</div> : null}
			{prefilling ? <p role="status" className="mb-3 text-sm text-cui-muted">Loading the selected record...</p> : null}
			{warning ? <div role="status" className="mb-3 rounded-lg border border-cui-warning/40 bg-cui-warning/15 px-3 py-2 text-sm text-cui-text">{warning}</div> : null}

			{!recordMode ? (
				<>
				{policies.length > 0 ? <p className="mb-2 text-xs text-cui-muted sm:hidden">Swipe horizontally to see policy details and actions.</p> : null}
				<div role="region" aria-label="Policies table; scroll horizontally for details and actions" tabIndex={0} className="overflow-x-auto rounded-lg border border-cui-border bg-white shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary">
					{loading || policies.length > 0 ? (
						<table className="w-full text-left text-sm" aria-busy={loading}>
							<thead className="bg-cui-light text-cui-muted">
								<tr>
									<th className="px-3 py-2">Insured</th>
									<th className="px-3 py-2">Carrier</th>
									<th className="px-3 py-2">LOB</th>
									<th className="px-3 py-2">Premium</th>
									<th className="px-3 py-2">Policy Number</th>
									<th className="px-3 py-2">Effective</th>
									<th className="px-3 py-2">Renewal</th>
									<th className="px-3 py-2">Status</th>
									<th className="px-3 py-2">Actions</th>
								</tr>
							</thead>
							<tbody>
								{loading && policies.length === 0 ? <tr><td colSpan={9} className="px-3 py-5">
									<span role="status" className="sr-only">Loading policies</span>
									<div aria-hidden="true" className="h-8 animate-pulse rounded bg-cui-light" />
								</td></tr> : null}
								{policies.map((policy) => (
									<tr key={policy.id} className="border-t border-cui-light">
										<td className="px-3 py-2 font-semibold text-cui-primary-strong">{policy.insured_name}</td>
										<td className="px-3 py-2"><CarrierPortalLink carrier={policy.carrier} line={policy.line_of_business} /></td>
										<td className="px-3 py-2">{policy.line_of_business}</td>
										<td className="px-3 py-2">${policy.premium.toLocaleString()}</td>
										<td className="px-3 py-2">{policy.policy_number || '--'}</td>
										<td className="px-3 py-2">{policy.effective_date}</td>
										<td className="px-3 py-2">{policy.renewal_date}</td>
										<td className="px-3 py-2">{policy.status}</td>
										<td className="px-3 py-2 text-xs">
											<button type="button" aria-label={`Edit ${policy.insured_name} policy ${policy.policy_number || policy.id}`} className="mr-2 font-semibold text-cui-primary-strong hover:underline" onClick={(event) => {
												editTrigger.current = event.currentTarget; setEditError(null); setEditingPolicy(policy);
											}}>
												Edit
											</button>
											<Link className="mr-2 font-semibold text-cui-primary underline" href={`/clients/${policy.client_id}?context_type=policy&context_id=${policy.id}`}>Open term</Link>
											<button type="button" className="font-semibold text-cui-danger hover:underline" onClick={() => void handleRemovePolicy(policy.id)}>
												Remove
											</button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					) : policiesLoadError ? null : (
						<div className="p-4 text-sm text-cui-muted">No policies found.</div>
					)}
				</div>
				</>
			) : null}

			{showNewPolicy ? (
				<AccountPolicyIntake intent="policy" uploadedDocuments={uploadedIntakeDocuments.current} disabled={isCreating || uploadingEvidence} onReviewed={(fields, documents) => {
					setIntakeDocuments(documents);
					setIntakeFields(fields);
					setNewPolicy((previous) => ({ ...previous,
						insured_name: fields.full_name ?? previous.insured_name, address: fields.address ?? previous.address,
						email: fields.email ?? previous.email, phone: fields.phone ?? previous.phone,
						carrier: fields.carrier ?? previous.carrier, policy_number: fields.policy_number ?? previous.policy_number,
						effective_date: fields.effective_date ?? previous.effective_date,
						renewal_date: fields.expiration_date ?? previous.renewal_date,
						premium: fields.premium ?? previous.premium, line_of_business: fields.line_of_business ?? previous.line_of_business,
						carrier_confirmed: false,
					}));
					setConfirmation((previous) => ({ ...previous, file_id: '', attested: false }));
				}}>
					{creatingAccount ? <>
						<h3 className="mb-2 text-sm font-semibold">Create the account for this policy</h3>
						<p className="mb-3 text-xs text-cui-muted">Save the account first, then review and record the policy. Cancelling the policy later keeps the saved account.</p>
						<NewAccountIntakeForm onCancel={() => setCreatingAccount(false)} onCreated={(account) => {
							setAccounts((previous) => [account, ...previous.filter((row) => row.id !== account.id)]);
							setNewPolicy((previous) => ({ ...previous, account_id: account.id, insured_name: account.full_name,
								phone: account.phone ?? '', email: account.email ?? '', address: account.address ?? '',
								...(policyReview ? { carrier: '', policy_number: '', effective_date: '', renewal_date: '', premium: '', line_of_business: '' } : {}),
								lead_id: '', carrier_confirmed: false, quote_id: null, quote_version: null,
								prior_policy_id: null, source: 'Policy Issuance' }));
							setAccountSearch(account.full_name); setRequestId(crypto.randomUUID());
							setQuoteTerms(null); setRenewalTerms(null); setSelectedInsuredAssetIds([]);
							setConfirmation({ confirmed_on: '', reference: '', file_id: '', attested: false });
							setPolicyReview(null); setIntakeMode(null); setIntakeFields({}); setIntakeDocuments([]); setReviewAttested(false);
							uploadedIntakeDocuments.current.clear();
							setCreatingAccount(false);
						}} />
					</> : <>
						{newPolicy.quote_id ? <div className="mb-3 rounded-lg border border-cui-primary/30 bg-cui-primary/5 p-3 text-xs">
							<p className="font-semibold">From selected quote — verify these details against carrier confirmation.</p>
							{quoteTerms?.limits ? <p className="mt-1 whitespace-pre-wrap">Quoted limits: {quoteTerms.limits}</p> : null}
							{quoteTerms?.deductibles ? <p className="mt-1 whitespace-pre-wrap">Quoted deductibles: {quoteTerms.deductibles}</p> : null}
						</div> : null}
						{newPolicy.prior_policy_id ? <div className="mb-3 rounded-lg border border-cui-primary/30 bg-cui-primary/5 p-3 text-xs">
							<p className="font-semibold">{newPolicy.source === 'Rewrite' ? 'Rewrite' : 'Renewal'} from {renewalTerms?.policyNumber || 'previous policy term'}.</p>
							<p className="mt-1">Carrier, line and premium are copied for review only. Enter the new term dates and policy number from carrier confirmation; nothing here renews, binds, or cancels the previous coverage.</p>
							{renewalTerms?.expirationDate ? <p className="mt-1">Prior term expired {renewalTerms.expirationDate}.</p> : null}
						</div> : null}
						{error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error}</p> : null}
						{warning ? <p role="status" className="mb-3 text-xs text-cui-muted">{warning}</p> : null}
						<form onChangeCapture={() => setPolicyDirty(true)} onSubmit={handleCreatePolicy} className="space-y-2">
							<fieldset disabled={isCreating} className="space-y-2">
							<label className="block text-sm">Search accounts
								<input aria-label="Search accounts" className="w-full rounded-lg border border-cui-border px-3 py-2" value={accountSearch} onChange={(e) => setAccountSearch(e.target.value)} />
							</label>
							<select required aria-label="Account" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.account_id} onChange={(e) => {
								const account = accounts.find((row) => row.id === e.target.value);
								setNewPolicy((prev) => ({ ...prev, account_id: e.target.value, lead_id: '', insured_name: account?.full_name ?? '',
									phone: account?.phone ?? '', email: account?.email ?? '',
									...(policyReview ? { address: '', carrier: '', policy_number: '', effective_date: '', renewal_date: '', premium: '', line_of_business: '' } : {}),
									carrier_confirmed: false, quote_id: null, quote_version: null, prior_policy_id: null, source: 'Policy Issuance' }));
								setRequestId(crypto.randomUUID()); setQuoteTerms(null); setRenewalTerms(null); setSelectedInsuredAssetIds([]);
								setConfirmation({ confirmed_on: '', reference: '', file_id: '', attested: false });
								setPolicyReview(null); setIntakeMode(null); setReviewAttested(false); setIntakeFields({}); setIntakeDocuments([]); uploadedIntakeDocuments.current.clear();
							}}>
								<option value="">Select existing account</option>
								{newPolicy.account_id && !accounts.some((row) => row.id === newPolicy.account_id) ? <option value={newPolicy.account_id}>Selected account ({newPolicy.account_id})</option> : null}
								{accounts.map((account) => <option key={account.id} value={account.id}>{account.full_name} · {account.email || account.phone || account.id}{account.producer_label ? ` · Owner: ${account.producer_label}` : ''}</option>)}
							</select>
							<button type="button" className="text-xs font-semibold text-cui-primary underline"
								disabled={Boolean(newPolicy.quote_id || newPolicy.prior_policy_id)}
								onClick={() => setCreatingAccount(true)}>Create a new account here</button>
							<p className="text-xs text-cui-muted">Choose an existing account to avoid duplicates. Contact fields below belong only to this policy.</p>
							{newPolicy.account_id && !intakeMode ? <fieldset className="rounded border border-cui-border p-3">
								<legend className="px-1 text-sm font-semibold">Add policy</legend>
								<div className="flex flex-wrap gap-2">
									<button type="button" className="crm-button crm-button-primary" onClick={() => setIntakeMode('upload')}>Upload a policy</button>
									<button type="button" className="crm-button" onClick={() => setIntakeMode('manual')}>Enter manually</button>
								</div>
							</fieldset> : null}
							{intakeMode ? <button type="button" className="text-xs font-semibold text-cui-primary underline" onClick={() => {
								if (!confirmDiscard()) return;
								setIntakeMode(null); setPolicyReview(null); setIntakeFields({}); setReviewAttested(false);
								setConfirmation({ confirmed_on: '', reference: '', file_id: '', attested: false });
								if (policyReview) setNewPolicy((previous) => ({ ...previous, carrier: '', policy_number: '', effective_date: '',
									renewal_date: '', premium: '', line_of_business: '', address: '', carrier_confirmed: false }));
							}}>Choose another entry method</button> : null}
							{newPolicy.account_id && intakeMode === 'upload' && !policyReview ? <div className="rounded border border-cui-border p-3">
								<QuoteDocumentIntake key={newPolicy.account_id} accountId={newPolicy.account_id}
									target={{ type: 'client', id: newPolicy.account_id }} purpose="policy" formOpen={false}
									onProcessed={policyIntakeProcessed} onUseSource={(source, fileId, jobId, index) => {
										const fields: ReviewedIntakeFields = {};
										for (const [field, candidate] of Object.entries(source.fields) as Array<[IntakeField, NonNullable<typeof source.fields[IntakeField]>]>) {
											if (candidate.state === 'found') fields[field] = [...new Set(candidate.values.map((entry) => entry.value))].join('\n');
										}
										setIntakeFields(fields); setPolicyReview({ source, fileId, jobId, index, accountId: newPolicy.account_id }); setReviewAttested(false);
										setNewPolicy((previous) => ({ ...previous, insured_name: fields.full_name ?? previous.insured_name,
											address: fields.address ?? previous.address, carrier: fields.carrier ?? previous.carrier,
											policy_number: fields.policy_number ?? previous.policy_number, effective_date: fields.effective_date ?? previous.effective_date,
											renewal_date: fields.expiration_date ?? previous.renewal_date, premium: fields.premium ?? previous.premium,
											line_of_business: fields.line_of_business ?? previous.line_of_business, carrier_confirmed: false }));
										setConfirmation((previous) => ({ ...previous, file_id: fileId, attested: false }));
									}} />
							</div> : null}
							{policyReview ? <fieldset className="space-y-2 rounded border border-cui-border p-3">
								<legend className="px-1 text-sm font-semibold">Review extracted policy</legend>
								{policyReview.source.warnings.map((message, index) => <p key={index} className="text-xs text-cui-warning">{message}</p>)}
								<details><summary className="cursor-pointer text-xs font-semibold text-cui-primary">Source evidence</summary>
									{policyReview.source.pages.map((page, index) => <details key={index} className="mt-2 text-xs">
										<summary className="cursor-pointer">Page {page.page}</summary>
										<pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{page.text}</pre>
									</details>)}
								</details>
								<label className="flex items-start gap-2 text-xs"><input type="checkbox" required checked={reviewAttested}
									onChange={(event) => setReviewAttested(event.target.checked)} />I checked these details against the original policy.</label>
							</fieldset> : null}
							{intakeMode && (intakeMode === 'manual' || policyReview) ? <>
							{intakeDocuments.length ? <button type="button" disabled={!newPolicy.account_id || uploadingEvidence}
								className="text-xs font-semibold text-cui-primary underline disabled:opacity-50" onClick={() => {
									void (async () => {
										setUploadingEvidence(true); setError(null);
										try {
											const evidenceId = await saveReviewedIntakeDocuments(newPolicy.account_id, intakeDocuments, intakeFields, uploadedIntakeDocuments.current);
											if (evidenceId) setConfirmation((previous) => ({ ...previous, file_id: evidenceId, attested: false }));
											setWarning('Source documents saved privately to this account. Review the evidence date and attest before recording the policy.');
										} catch (failure) { setError(failure instanceof Error ? failure.message : 'Source upload failed. Retry before recording coverage.'); }
										finally { setUploadingEvidence(false); }
									})();
								}}>{uploadingEvidence ? 'Saving source documents...' : 'Save reviewed source documents to this account'}</button> : null}
							<input aria-label="Search leads to complete" placeholder="Search optional lead to complete" disabled={!newPolicy.account_id} className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} />
							<select aria-label="Lead to complete" disabled={!newPolicy.account_id || Boolean(newPolicy.prior_policy_id)} className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.lead_id} onChange={(e) => setNewPolicy((prev) => ({ ...prev, lead_id: e.target.value, carrier_confirmed: false }))}>
								<option value="">Do not complete a lead</option>
								{newPolicy.lead_id && !leads.some((row) => row.id === newPolicy.lead_id) ? <option value={newPolicy.lead_id}>Selected lead ({newPolicy.lead_id})</option> : null}
								{leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.full_name} · {lead.email || lead.id}</option>)}
							</select>
							{newPolicy.lead_id ? <p className="text-xs text-cui-muted">This selected lead will be linked to the account and marked Won in the same transaction.</p> : null}
							<fieldset className="rounded-lg border border-cui-border p-3">
								<legend className="px-1 text-sm font-semibold text-cui-text">Insured assets for this policy term</legend>
								<p className="mb-2 text-xs text-cui-muted">Select the assets covered on this term.</p>
								{loadingInsuredAssets ? <p role="status" className="text-xs text-cui-muted">Loading account assets...</p> : null}
								{insuredAssetError ? <p role="alert" className="text-xs text-cui-danger">{insuredAssetError}
									<button type="button" className="ml-2 font-semibold underline" onClick={() => setInsuredAssetRefresh((value) => value + 1)}>Retry asset list</button>
								</p> : null}
								{!loadingInsuredAssets && insuredAssets.length === 0 ? <p className="text-xs text-cui-muted">No active account assets available. You can record the policy without a schedule.</p> : null}
								<div className="max-h-40 space-y-2 overflow-y-auto">
									{insuredAssets.map((asset) => <label key={asset.id} className="flex items-start gap-2 text-xs text-cui-text">
										<input type="checkbox" checked={selectedInsuredAssetIds.includes(asset.id)} onChange={(event) => setSelectedInsuredAssetIds((previous) =>
											event.target.checked ? [...previous, asset.id] : previous.filter((id) => id !== asset.id))} />
										<span><span className="font-semibold">{asset.title}</span> · {asset.asset_type}{asset.value ? ` · ${asset.value}` : ''}</span>
									</label>)}
								</div>
							</fieldset>
							<input required aria-label="Insured name" type="text" placeholder="Insured Name" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.insured_name} onChange={(e) => setNewPolicy((prev) => ({ ...prev, insured_name: e.target.value }))} />
							<input type="text" placeholder="Policy contact phone (optional)" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.phone} onChange={(e) => setNewPolicy((prev) => ({ ...prev, phone: e.target.value }))} />
							<input type="email" placeholder="Policy contact email (optional)" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.email} onChange={(e) => setNewPolicy((prev) => ({ ...prev, email: e.target.value }))} />
							<input type="text" placeholder="Policy address (optional)" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.address} onChange={(e) => setNewPolicy((prev) => ({ ...prev, address: e.target.value }))} />
							<input required type="text" placeholder="Source" readOnly={Boolean(newPolicy.prior_policy_id)} className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.source} onChange={(e) => setNewPolicy((prev) => ({ ...prev, source: e.target.value }))} />
							<input required type="text" placeholder="Carrier" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.carrier} onChange={(e) => setNewPolicy((prev) => ({ ...prev, carrier: e.target.value }))} />
							<select required aria-label="Line of business" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.line_of_business} onChange={(e) => setNewPolicy((prev) => ({ ...prev, line_of_business: e.target.value }))}>
								<option value="">Line of Business</option>
								{newPolicy.line_of_business && !['Auto', 'Home', 'Life', 'Commercial'].includes(newPolicy.line_of_business) ? <option value={newPolicy.line_of_business}>{newPolicy.line_of_business}</option> : null}
								<option value="Auto">Auto</option>
								<option value="Home">Home</option>
								<option value="Life">Life</option>
								<option value="Commercial">Commercial</option>
							</select>
							<fieldset className="space-y-2 rounded border border-cui-border p-3">
								<legend className="px-1 text-sm font-semibold">Coverage and insured property</legend>
								{(() => {
									const line = newPolicy.line_of_business;
									const kind = /commercial/i.test(line) ? 'Commercial' : /auto/i.test(line) ? 'Auto' : /home/i.test(line) ? 'Home' : '';
									const prompts = policyDetailPrompts[kind];
									return INTAKE_DETAIL_FIELDS.filter((field) => !prompts || field in prompts || Boolean(intakeFields[field])).map((field) =>
										<label key={field} className="block text-xs font-semibold">{INTAKE_FIELDS[field]}
											<textarea className="crm-input mt-1 font-normal" rows={2} placeholder={prompts?.[field]}
												value={intakeFields[field] ?? ''} onChange={(event) => {
													setIntakeFields((previous) => ({ ...previous, [field]: event.target.value })); setReviewAttested(false);
												}} />
										</label>);
								})()}
							</fieldset>
							<input required type="number" min="0" step="0.01" placeholder="Premium" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.premium} onChange={(e) => setNewPolicy((prev) => ({ ...prev, premium: e.target.value }))} />
							<input name="policyNumber" required type="text" placeholder="Policy Number" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.policy_number} onChange={(e) => setNewPolicy((prev) => ({ ...prev, policy_number: e.target.value }))} />
							<input required aria-label="Effective date" type="date" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.effective_date} onChange={(e) => setNewPolicy((prev) => ({ ...prev, effective_date: e.target.value }))} />
							<input required aria-label="Expiration date" type="date" className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={newPolicy.renewal_date} onChange={(e) => setNewPolicy((prev) => ({ ...prev, renewal_date: e.target.value }))} />
							<PolicyCoverageEvidence accountId={newPolicy.account_id} value={confirmation}
								onChange={setConfirmation} onBusyChange={setUploadingEvidence} />
							<label className="flex items-start gap-2 text-sm text-cui-text">
								<input required type="checkbox" checked={newPolicy.carrier_confirmed} onChange={(e) => setNewPolicy((prev) => ({ ...prev, carrier_confirmed: e.target.checked }))} />
								Carrier binding or issuance confirmed.
							</label>

							<label className="flex items-center gap-2 text-sm text-cui-muted">
								<input type="checkbox" checked={newPolicy.email_consent} onChange={(e) => setNewPolicy((prev) => ({ ...prev, email_consent: e.target.checked }))} />
								Send this issuance confirmation by email (client consent verified).
							</label>

							<button type="submit" disabled={isCreating || uploadingEvidence || loadingInsuredAssets || Boolean(insuredAssetError)} className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60">
								{isCreating ? 'Saving Policy...' : 'Save Policy'}
							</button>
							<button type="button" onClick={() => { if (recordMode) { back(); return; } if (confirmDiscard()) { setShowNewPolicy(false); setPolicyDirty(false); } }} className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border">
								Cancel
							</button>
							</> : <button type="button" onClick={() => { if (recordMode) { back(); return; } if (confirmDiscard()) { setShowNewPolicy(false); setPolicyDirty(false); } }}
								className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border">Cancel</button>}
							</fieldset>
						</form>
					</>}
				</AccountPolicyIntake>
			) : null}

			{editingPolicy ? (
				<Dialog.Root open onOpenChange={(open) => { if (!open) closePolicyEditor(); }}>
					<Dialog.Portal>
					<Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
					<Dialog.Content aria-describedby={undefined}
						className="fixed left-1/2 top-1/2 z-40 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl"
						onCloseAutoFocus={(event) => { if (editTrigger.current?.isConnected) { event.preventDefault(); editTrigger.current.focus(); } }}>
						<div className="mb-3 flex items-center justify-between gap-3">
							<Dialog.Title className="text-lg font-bold text-cui-text">Edit Policy</Dialog.Title>
							<button type="button" aria-label="Close policy editor" disabled={isSavingEdit} onClick={closePolicyEditor} className="rounded px-2 py-1 text-cui-muted hover:bg-cui-light disabled:opacity-60">×</button>
						</div>
						<form onChangeCapture={() => setPolicyDirty(true)} onSubmit={handleUpdatePolicy} className="space-y-2">
							<fieldset disabled={isSavingEdit} className="space-y-2">
							<label className="block text-sm font-semibold">Insured name
							<input required type="text" className="crm-input mt-1 font-normal" value={editingPolicy.insured_name} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, insured_name: e.target.value } : prev))} /></label>
							<label className="block text-sm font-semibold">Carrier
							<input required type="text" className="crm-input mt-1 font-normal" value={editingPolicy.carrier} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, carrier: e.target.value } : prev))} /></label>
							<label className="block text-sm font-semibold">Line of business
							<select required className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm" value={editingPolicy.line_of_business} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, line_of_business: e.target.value } : prev))}>
								<option value="Auto">Auto</option>
								<option value="Home">Home</option>
								<option value="Life">Life</option>
								<option value="Commercial">Commercial</option>
							</select></label>
							<label className="block text-sm font-semibold">Premium
							<input required type="number" min="0" step="0.01" className="crm-input mt-1 font-normal" value={editingPolicy.premium} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, premium: Number(e.target.value) } : prev))} /></label>
							<label className="block text-sm font-semibold">Policy number
							<input name="policyNumber" required type="text" className="crm-input mt-1 font-normal" value={editingPolicy.policy_number || ''} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, policy_number: e.target.value } : prev))} /></label>
							<label className="block text-sm font-semibold">Effective date
							<input required type="date" className="crm-input mt-1 font-normal" value={editingPolicy.effective_date} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, effective_date: e.target.value } : prev))} /></label>
							<label className="block text-sm font-semibold">Renewal date
							<input required type="date" className="crm-input mt-1 font-normal" value={editingPolicy.renewal_date} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, renewal_date: e.target.value } : prev))} /></label>
							<label className="block text-sm font-semibold">Status
							<input required type="text" className="crm-input mt-1 font-normal" value={editingPolicy.status} onChange={(e) => setEditingPolicy((prev) => (prev ? { ...prev, status: e.target.value } : prev))} /></label>
							</fieldset>

							{editError ? <p role="alert" className="text-sm text-rose-700">{editError}</p> : null}
							<button type="submit" disabled={isSavingEdit} className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60">
								{isSavingEdit ? 'Saving Changes...' : 'Save Changes'}
							</button>
							<button type="button" disabled={isSavingEdit} onClick={closePolicyEditor} className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border">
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
