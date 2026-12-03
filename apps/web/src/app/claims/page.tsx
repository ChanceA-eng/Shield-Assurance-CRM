"use client";

import React, { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import SectionLayout from '../../components/crm/SectionLayout';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';

interface Claim {
  id: string;
  policy_id: string;
  client_id: string;
  version: number;
  type: string;
  status: string;
  description?: string | null;
  date_of_loss: string;
  created_at: string;
  policies?: { insured_name?: string; carrier?: string } | null;
  clients?: { full_name?: string } | null;
  events?: ClaimEvent[];
}

interface ClaimEvent {
  id: string;
  actor_id: string | null;
  event_type: string;
  from_status: string | null;
  to_status: string;
  snapshot: Record<string, unknown>;
  created_at: string;
}

interface PolicyOption {
  id: string;
  client_id: string;
  insured_name: string;
  carrier: string;
}

interface NewClaimForm {
  policy_id: string;
  client_id: string;
  type: string;
  status: 'open';
  description: string;
  date_of_loss: string;
}

export default function ClaimsPage(): JSX.Element {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [policies, setPolicies] = useState<PolicyOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadVersion = useRef(0);
  const [showNewClaim, setShowNewClaim] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newClaimDirty, setNewClaimDirty] = useState(false);
  const [newClaimError, setNewClaimError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editingClaim, setEditingClaim] = useState<Claim | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editDirty, setEditDirty] = useState(false);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const editClaimId = useRef<string | null>(null);
  const newClaimTrigger = useRef<HTMLButtonElement | null>(null);
  const { confirmDiscard, markSaved } = useUnsavedChanges(Boolean(editingClaim) && editDirty);
  const { confirmDiscard: confirmNewClaimDiscard, markSaved: markNewClaimSaved } = useUnsavedChanges(showNewClaim && newClaimDirty);
  const closeEditor = (): void => {
    if (!isSavingEdit && confirmDiscard()) {
      setEditingClaim(null);
      setEditDirty(false);
      setEditError(null);
    }
  };
  const closeNewClaim = (): void => {
    if (!isCreating && confirmNewClaimDiscard()) {
      setShowNewClaim(false);
      setNewClaim({ policy_id: '', client_id: '', type: '', status: 'open', description: '', date_of_loss: '' });
      setNewClaimDirty(false);
      setNewClaimError(null);
      markNewClaimSaved();
    }
  };
  const [statusFilter, setStatusFilter] = useState('open');
  const [historyClaimId, setHistoryClaimId] = useState<string | null>(null);
  const [newClaim, setNewClaim] = useState<NewClaimForm>({
    policy_id: '',
    client_id: '',
    type: '',
    status: 'open',
    description: '',
    date_of_loss: '',
  });

  const fetchClaims = async (): Promise<void> => {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/claims?status=${statusFilter}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Claims could not be loaded. Try again.');
      const data = (await res.json()) as Claim[];
      if (version === loadVersion.current) setClaims(data);
    } catch {
      if (version === loadVersion.current) setLoadError('Claims could not be loaded. Try again.');
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  const fetchPolicies = async (): Promise<void> => {
    const res = await fetch('/api/policies', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as PolicyOption[];
    setPolicies(data);
  };

  useEffect(() => {
    void fetchClaims();
    return () => { loadVersion.current++; };
  }, [statusFilter]);

  useEffect(() => {
    void fetchPolicies();
  }, []);

  const handleCreateClaim = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setIsCreating(true);
    setNewClaimError(null);

    try {
    const res = await fetch('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newClaim),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Claim could not be created. Please try again.' }))) as { message?: string };
      setNewClaimError(payload.message ?? 'Claim could not be created. Please try again.');
      return;
    }

    markNewClaimSaved();
    setShowNewClaim(false);
    setNewClaimDirty(false);
    setNewClaim({
      policy_id: '',
      client_id: '',
      type: '',
      status: 'open',
      description: '',
      date_of_loss: '',
    });
    await fetchClaims();
    } catch {
      setNewClaimError('Claim creation could not be confirmed. Retry this form.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateClaim = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!editingClaim) return;
    setIsSavingEdit(true);
    setEditError(null);

    try {
    const res = await fetch('/api/claims', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: editingClaim.id,
        version: editingClaim.version,
        policy_id: editingClaim.policy_id,
        client_id: editingClaim.client_id,
        type: editingClaim.type,
        status: editingClaim.status,
        description: editingClaim.description || '',
        date_of_loss: editingClaim.date_of_loss,
      }),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Claim could not be updated. Please try again.' }))) as { message?: string };
      setEditError(payload.message ?? 'Claim could not be updated. Please try again.');
      return;
    }

    markSaved();
    setEditDirty(false);
    await fetchClaims();
    setEditingClaim(null);
    } catch {
      setEditError('Claim update could not be confirmed. Please try again.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleRemoveClaim = async (id: string): Promise<void> => {
    const confirmed = window.confirm('Close this claim? It will remain in the account history.');
    if (!confirmed) return;

    const res = await fetch('/api/claims', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Claim could not be removed. Please try again.' }))) as { message?: string };
      setError(payload.message ?? 'Claim could not be removed. Please try again.');
      return;
    }

    await fetchClaims();
  };

  return (
    <SectionLayout title="Claims">
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-cui-muted">Open claims tied directly to policy and client records.</p>
        <button
          type="button"
          ref={newClaimTrigger}
          onClick={() => setShowNewClaim(true)}
          className="rounded-lg border border-cui-primary-hover bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover"
        >
          + New Claim
        </button>
      </div>

      {error ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}
      {loadError ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{loadError} <button type="button" className="underline" onClick={() => void fetchClaims()}>Retry</button></div> : null}

      {claims.length > 0 ? <p className="mb-2 text-xs text-cui-muted sm:hidden">Swipe horizontally to see more claim details and actions.</p> : null}
        <div role="region" aria-label="Claims table; scroll horizontally for details and actions" tabIndex={0} className="overflow-x-auto rounded-lg border border-cui-border bg-white shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary">
          <div className="flex items-center justify-between border-b border-cui-light px-3 py-2">
            <p className="text-xs text-cui-muted">Claim updates are recorded with agent and timestamp.</p>
            <select
              aria-label="Claim status filter"
              className="rounded-lg border border-cui-border px-2 py-1 text-xs"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="open">Open</option>
              <option value="in_review">In Review</option>
              <option value="closed">Closed</option>
              <option value="all">All claims</option>
            </select>
          </div>
            <table className="w-full text-left text-sm" aria-busy={loading}>
              <thead className="bg-cui-light text-cui-muted">
                <tr>
                  <th className="px-3 py-2">Insured</th>
                  <th className="px-3 py-2">Carrier</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Date of Loss</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? <tr><td colSpan={6} className="h-24 px-3 py-4"><span role="status" className="sr-only">Loading claims</span></td></tr>
                  : loadError ? null : claims.length === 0 ? <tr><td colSpan={6} className="p-4 text-sm text-cui-muted">No claims found for this filter.</td></tr> : claims.map((claim) => (
                  <React.Fragment key={claim.id}>
                  <tr className="border-t border-cui-light">
                    <td className="px-3 py-2 font-semibold text-cui-primary-strong">{claim.policies?.insured_name ?? claim.clients?.full_name ?? '--'}</td>
                    <td className="px-3 py-2">{claim.policies?.carrier ?? '--'}</td>
                    <td className="px-3 py-2">{claim.type}</td>
                    <td className="px-3 py-2">{claim.date_of_loss}</td>
                    <td className="px-3 py-2">{claim.status}</td>
                    <td className="px-3 py-2 text-xs">
                      <button type="button" className="mr-2 font-semibold text-cui-primary-strong hover:underline" ref={(element) => {
                        if (claim.id === editClaimId.current) editTrigger.current = element;
                      }} onClick={(event) => {
                        editClaimId.current = claim.id;
                        editTrigger.current = event.currentTarget;
                        setEditError(null);
                        setEditDirty(false);
                        setEditingClaim(claim);
                      }}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="mr-2 font-semibold text-cui-primary-strong hover:underline"
                        onClick={() => setHistoryClaimId(historyClaimId === claim.id ? null : claim.id)}
                      >
                        History ({claim.events?.length ?? 0})
                      </button>
                      <button type="button" className="font-semibold text-[#c23934] hover:underline" onClick={() => void handleRemoveClaim(claim.id)}>
                        Close
                      </button>
                    </td>
                  </tr>
                  {historyClaimId === claim.id ? (
                    <tr className="border-t border-cui-light bg-cui-light">
                      <td colSpan={6} className="px-4 py-3">
                        {claim.events?.length ? (
                          <ol className="space-y-2">
                            {claim.events.map((event) => (
                              <li key={event.id} className="text-xs text-cui-muted">
                                <span className="font-semibold">{event.event_type.replaceAll('_', ' ')}</span>
                                {event.from_status ? `: ${event.from_status} to ${event.to_status}` : `: ${event.to_status}`}
                                {' - '}{new Date(event.created_at).toLocaleString()}
                                {typeof event.snapshot.description === 'string' ? ` - ${event.snapshot.description}` : ''}
                              </li>
                            ))}
                          </ol>
                        ) : <p className="text-xs text-cui-muted">No recorded changes yet.</p>}
                      </td>
                    </tr>
                  ) : null}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
        </div>

      {showNewClaim ? (
        <Dialog.Root open onOpenChange={(open) => { if (!open) closeNewClaim(); }}>
          <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
          <Dialog.Content aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-40 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl"
            onCloseAutoFocus={(event) => {
              if (newClaimTrigger.current?.isConnected) { event.preventDefault(); newClaimTrigger.current.focus(); }
            }}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <Dialog.Title className="text-lg font-bold text-cui-text">New Claim</Dialog.Title>
              <button type="button" aria-label="Close new claim form" disabled={isCreating} onClick={closeNewClaim} className="rounded px-2 py-1 text-cui-muted hover:bg-cui-light disabled:opacity-60">×</button>
            </div>
            <form onChangeCapture={() => setNewClaimDirty(true)} onSubmit={handleCreateClaim} className="space-y-2">
              <fieldset disabled={isCreating} className="space-y-2">
              <label className="block text-sm font-semibold">Policy
              <select
                required
                className="crm-input mt-1 font-normal"
                value={newClaim.policy_id}
                onChange={(e) => {
                  const selected = policies.find((policy) => policy.id === e.target.value);
                  setNewClaim((prev) => ({
                    ...prev,
                    policy_id: e.target.value,
                    client_id: selected?.client_id ?? '',
                  }));
                }}
              >
                <option value="">Select Policy</option>
                {policies.map((policy) => (
                  <option key={policy.id} value={policy.id}>
                    {policy.insured_name} - {policy.carrier}
                  </option>
                ))}
              </select></label>

              <label className="block text-sm font-semibold">Claim type
              <select
                required
                className="crm-input mt-1 font-normal"
                value={newClaim.type}
                onChange={(e) => setNewClaim((prev) => ({ ...prev, type: e.target.value }))}
              >
                <option value="">Claim Type</option>
                <option value="Auto">Auto</option>
                <option value="Home">Home</option>
                <option value="Liability">Liability</option>
                <option value="Commercial">Commercial</option>
              </select></label>

              <label className="block text-sm font-semibold">Date of loss
              <input
                required
                type="date"
                className="crm-input mt-1 font-normal"
                value={newClaim.date_of_loss}
                onChange={(e) => setNewClaim((prev) => ({ ...prev, date_of_loss: e.target.value }))}
              /></label>

              <label className="block text-sm font-semibold">Description
              <textarea
                className="crm-input mt-1 min-h-20 font-normal"
                value={newClaim.description}
                onChange={(e) => setNewClaim((prev) => ({ ...prev, description: e.target.value }))}
              /></label>
              </fieldset>

              {newClaimError ? <p role="alert" className="text-sm text-rose-700">{newClaimError}</p> : null}
              <button
                type="submit"
                disabled={isCreating}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isCreating ? 'Saving Claim...' : 'Save Claim'}
              </button>

              <button
                type="button"
                disabled={isCreating}
                onClick={closeNewClaim}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
            </form>
          </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}

      {editingClaim ? (
        <Dialog.Root open onOpenChange={(open) => { if (!open) closeEditor(); }}>
          <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
          <Dialog.Content aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-40 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl"
            onCloseAutoFocus={(event) => {
              const target = editTrigger.current?.isConnected ? editTrigger.current : newClaimTrigger.current;
              if (target?.isConnected) { event.preventDefault(); target.focus(); }
            }}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <Dialog.Title className="text-lg font-bold text-cui-text">Edit Claim</Dialog.Title>
              <button type="button" aria-label="Close claim editor" disabled={isSavingEdit} onClick={closeEditor} className="rounded px-2 py-1 text-cui-muted hover:bg-cui-light disabled:opacity-60">×</button>
            </div>
            <form onChangeCapture={() => setEditDirty(true)} onSubmit={handleUpdateClaim} className="space-y-2">
              <fieldset disabled={isSavingEdit} className="space-y-2">
              <label className="block text-sm font-semibold">Policy
              <select
                required
                className="crm-input mt-1 font-normal"
                value={editingClaim.policy_id}
                onChange={(e) =>
                  setEditingClaim((prev) => {
                    if (!prev) return prev;
                    const selected = policies.find((policy) => policy.id === e.target.value);
                    return { ...prev, policy_id: e.target.value, client_id: selected?.client_id ?? prev.client_id };
                  })
                }
              >
                {policies.map((policy) => (
                  <option key={policy.id} value={policy.id}>
                    {policy.insured_name} - {policy.carrier}
                  </option>
                ))}
              </select></label>
              <label className="block text-sm font-semibold">Claim type
              <select
                required
                className="crm-input mt-1 font-normal"
                value={editingClaim.type}
                onChange={(e) => setEditingClaim((prev) => (prev ? { ...prev, type: e.target.value } : prev))}
              >
                <option value="Auto">Auto</option>
                <option value="Home">Home</option>
                <option value="Liability">Liability</option>
                <option value="Commercial">Commercial</option>
              </select></label>
              <label className="block text-sm font-semibold">Date of loss
              <input
                required
                type="date"
                className="crm-input mt-1 font-normal"
                value={editingClaim.date_of_loss}
                onChange={(e) => setEditingClaim((prev) => (prev ? { ...prev, date_of_loss: e.target.value } : prev))}
              /></label>
              <label className="block text-sm font-semibold">Description
              <textarea
                className="crm-input mt-1 font-normal"
                value={editingClaim.description || ''}
                onChange={(e) => setEditingClaim((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
              /></label>
              <label className="block text-sm font-semibold">Status
              <select
                className="crm-input mt-1 font-normal"
                value={editingClaim.status}
                onChange={(e) => setEditingClaim((prev) => (prev ? { ...prev, status: e.target.value } : prev))}
              >
                <option value="open">Open</option>
                <option value="in_review">In Review</option>
                <option value="closed">Closed</option>
              </select></label>
              </fieldset>

              {editError ? <p role="alert" className="text-sm text-rose-700">{editError}</p> : null}
              <button
                type="submit"
                disabled={isSavingEdit}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isSavingEdit ? 'Saving Changes...' : 'Save Changes'}
              </button>
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={closeEditor}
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
