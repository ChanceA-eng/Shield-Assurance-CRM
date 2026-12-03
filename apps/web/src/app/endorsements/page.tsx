"use client";

import React, { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import SectionLayout from '../../components/crm/SectionLayout';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';

interface Endorsement {
  id: string;
  policy_id: string;
  client_id: string;
  type: string;
  description?: string | null;
  effective_date: string;
  status: string;
  created_at: string;
  policies?: { insured_name?: string; carrier?: string } | null;
  clients?: { full_name?: string } | null;
}

interface PolicyOption {
  id: string;
  client_id: string;
  insured_name: string;
  carrier: string;
}

interface NewEndorsementForm {
  policy_id: string;
  client_id: string;
  type: string;
  description: string;
  effective_date: string;
  status: 'open';
}

export default function EndorsementsPage(): JSX.Element {
  const [endorsements, setEndorsements] = useState<Endorsement[]>([]);
  const [policies, setPolicies] = useState<PolicyOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadVersion = useRef(0);
  const [showNewEndorsement, setShowNewEndorsement] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editingEndorsement, setEditingEndorsement] = useState<Endorsement | null>(null);
  const [newEndorsement, setNewEndorsement] = useState<NewEndorsementForm>({
    policy_id: '',
    client_id: '',
    type: '',
    description: '',
    effective_date: '',
    status: 'open',
  });
  const endorsementEditBaseline = useRef<string | null>(null);
  const newEndorsementTrigger = useRef<HTMLButtonElement | null>(null);
  const editEndorsementTrigger = useRef<HTMLButtonElement | null>(null);
  const editEndorsementId = useRef<string | null>(null);
  const { confirmDiscard: confirmNewEndorsementDiscard, markSaved: markNewEndorsementSaved } =
    useUnsavedChanges(showNewEndorsement && Boolean(newEndorsement.policy_id || newEndorsement.type || newEndorsement.description || newEndorsement.effective_date));
  const { confirmDiscard: confirmEndorsementEditDiscard, markSaved: markEndorsementEditSaved } =
    useUnsavedChanges(Boolean(editingEndorsement) && JSON.stringify(editingEndorsement) !== endorsementEditBaseline.current);
  const closeNewEndorsement = (): void => {
    if (isCreating || !confirmNewEndorsementDiscard()) return;
    setShowNewEndorsement(false);
    setNewEndorsement({ policy_id: '', client_id: '', type: '', description: '', effective_date: '', status: 'open' });
    setError(null);
    markNewEndorsementSaved();
  };
  const closeEndorsementEditor = (): void => {
    if (isSavingEdit || !confirmEndorsementEditDiscard()) return;
    setEditingEndorsement(null);
    endorsementEditBaseline.current = null;
    setError(null);
    markEndorsementEditSaved();
  };

  const fetchEndorsements = async (): Promise<void> => {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/endorsements?status=open', { cache: 'no-store' });
      if (!res.ok) throw new Error('Endorsements could not be loaded. Try again.');
      const data = (await res.json()) as Endorsement[];
      if (version === loadVersion.current) setEndorsements(data);
    } catch (failure) {
      if (version === loadVersion.current) setLoadError(failure instanceof Error ? failure.message : 'Endorsements could not be loaded. Try again.');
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
    void fetchEndorsements();
    void fetchPolicies();
    return () => { loadVersion.current++; };
  }, []);

  const handleCreateEndorsement = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setIsCreating(true);
    setError(null);

    try {
    const res = await fetch('/api/endorsements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newEndorsement),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Endorsement could not be created. Please try again.' }))) as {
        message?: string;
      };
      setError(payload.message ?? 'Endorsement could not be created. Please try again.');
      return;
    }

    setShowNewEndorsement(false);
    setNewEndorsement({
      policy_id: '',
      client_id: '',
      type: '',
      description: '',
      effective_date: '',
      status: 'open',
    });
    markNewEndorsementSaved();
    await fetchEndorsements();
    } catch {
      setError('Endorsement creation could not be confirmed. Check the list before trying again.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateEndorsement = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!editingEndorsement) return;
    setIsSavingEdit(true);
    setError(null);

    try {
    const res = await fetch('/api/endorsements', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: editingEndorsement.id,
        policy_id: editingEndorsement.policy_id,
        client_id: editingEndorsement.client_id,
        type: editingEndorsement.type,
        description: editingEndorsement.description || '',
        effective_date: editingEndorsement.effective_date,
        status: editingEndorsement.status,
      }),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Endorsement could not be updated. Please try again.' }))) as { message?: string };
      setError(payload.message ?? 'Endorsement could not be updated. Please try again.');
      return;
    }

    endorsementEditBaseline.current = null;
    markEndorsementEditSaved();
    await fetchEndorsements();
    setEditingEndorsement(null);
    } catch {
      setError('Endorsement update could not be confirmed. Check the list before trying again.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleRemoveEndorsement = async (id: string): Promise<void> => {
    const confirmed = window.confirm('Remove this endorsement? This action cannot be undone.');
    if (!confirmed) return;

    const res = await fetch('/api/endorsements', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Endorsement could not be removed. Please try again.' }))) as { message?: string };
      setError(payload.message ?? 'Endorsement could not be removed. Please try again.');
      return;
    }

    await fetchEndorsements();
  };

  return (
    <SectionLayout title="Endorsements">
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-cui-muted">Open policy changes linked directly to client and policy records.</p>
        <button
          type="button"
          ref={newEndorsementTrigger}
          onClick={() => { setError(null); setShowNewEndorsement(true); }}
          className="rounded-lg border border-cui-primary-hover bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover"
        >
          + New Endorsement
        </button>
      </div>

      {error && !showNewEndorsement && !editingEndorsement ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}
      {loadError ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
        {loadError} <button type="button" className="underline" onClick={() => void fetchEndorsements()}>Retry</button>
      </div> : null}

        {endorsements.length > 0 ? <p className="mb-2 text-xs text-cui-muted sm:hidden">Swipe horizontally to see endorsement details and actions.</p> : null}
        <div role="region" aria-label="Endorsements table; scroll horizontally for details and actions" tabIndex={0} className="overflow-x-auto rounded-lg border border-cui-border bg-white shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary">
            <table className="w-full text-left text-sm" aria-busy={loading}>
              <thead className="bg-cui-light text-cui-muted">
                <tr>
                  <th className="px-3 py-2">Insured</th>
                  <th className="px-3 py-2">Carrier</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Effective Date</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? <tr><td colSpan={6} className="h-24 px-3 py-4"><span role="status" className="sr-only">Loading endorsements</span></td></tr>
                  : loadError ? null : endorsements.length === 0 ? <tr><td colSpan={6} className="p-4 text-sm text-cui-muted">No open endorsements found.</td></tr> : endorsements.map((endorsement) => (
                  <tr key={endorsement.id} className="border-t border-cui-light">
                    <td className="px-3 py-2 font-semibold text-cui-primary-strong">
                      {endorsement.policies?.insured_name ?? endorsement.clients?.full_name ?? '--'}
                    </td>
                    <td className="px-3 py-2">{endorsement.policies?.carrier ?? '--'}</td>
                    <td className="px-3 py-2">{endorsement.type}</td>
                    <td className="px-3 py-2">{endorsement.effective_date}</td>
                    <td className="px-3 py-2">{endorsement.status}</td>
                    <td className="px-3 py-2 text-xs">
                      <button
                        type="button"
                        ref={(element) => { if (editEndorsementId.current === endorsement.id) editEndorsementTrigger.current = element; }}
                        className="mr-2 font-semibold text-cui-primary-strong hover:underline"
                        onClick={(event) => {
                          setError(null);
                          editEndorsementId.current = endorsement.id;
                          editEndorsementTrigger.current = event.currentTarget;
                          endorsementEditBaseline.current = JSON.stringify(endorsement);
                          setEditingEndorsement(endorsement);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="font-semibold text-[#c23934] hover:underline"
                        onClick={() => void handleRemoveEndorsement(endorsement.id)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
        </div>

      {showNewEndorsement ? (
        <Dialog.Root open={showNewEndorsement} onOpenChange={(open) => { if (!open) closeNewEndorsement(); }}>
          <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
          <Dialog.Content aria-describedby={undefined} onCloseAutoFocus={(event) => { if (newEndorsementTrigger.current?.isConnected) { event.preventDefault(); newEndorsementTrigger.current.focus(); } }} className="fixed left-1/2 top-1/2 z-40 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl">
            <Dialog.Title className="mb-3 text-lg font-bold text-cui-text">New Endorsement</Dialog.Title>
            {error ? <div role="alert" className="mb-2 text-sm text-rose-700">{error}</div> : null}
            <form onSubmit={handleCreateEndorsement} className="space-y-2">
              <fieldset disabled={isCreating} className="space-y-2">
              <label className="block text-xs text-cui-muted">
                Policy
                <select
                  required
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={newEndorsement.policy_id}
                  onChange={(e) => {
                    const selected = policies.find((policy) => policy.id === e.target.value);
                    setNewEndorsement((prev) => ({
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
                </select>
              </label>

              <label className="block text-xs text-cui-muted">
                Endorsement type
                <select
                  required
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={newEndorsement.type}
                  onChange={(e) => setNewEndorsement((prev) => ({ ...prev, type: e.target.value }))}
                >
                  <option value="">Select type</option>
                  <option value="Address Change">Address Change</option>
                  <option value="Vehicle Change">Vehicle Change</option>
                  <option value="Driver Change">Driver Change</option>
                  <option value="Coverage Change">Coverage Change</option>
                </select>
              </label>

              <label className="block text-xs text-cui-muted">
                Effective date
                <input
                  required
                  type="date"
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={newEndorsement.effective_date}
                  onChange={(e) => setNewEndorsement((prev) => ({ ...prev, effective_date: e.target.value }))}
                />
              </label>

              <label className="block text-xs text-cui-muted">
                Description
                <textarea
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={newEndorsement.description}
                  onChange={(e) => setNewEndorsement((prev) => ({ ...prev, description: e.target.value }))}
                />
              </label>

              <button
                type="submit"
                disabled={isCreating}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isCreating ? 'Saving Endorsement...' : 'Save Endorsement'}
              </button>

              <button
                type="button"
                onClick={closeNewEndorsement}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
              </fieldset>
            </form>
          </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}

      {editingEndorsement ? (
        <Dialog.Root open onOpenChange={(open) => { if (!open) closeEndorsementEditor(); }}>
          <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
          <Dialog.Content aria-describedby={undefined} onCloseAutoFocus={(event) => {
            const target = editEndorsementTrigger.current?.isConnected ? editEndorsementTrigger.current : newEndorsementTrigger.current;
            if (target?.isConnected) { event.preventDefault(); target.focus(); }
          }} className="fixed left-1/2 top-1/2 z-40 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl">
            <Dialog.Title className="mb-3 text-lg font-bold text-cui-text">Edit Endorsement</Dialog.Title>
            {error ? <div role="alert" className="mb-2 text-sm text-rose-700">{error}</div> : null}
            <form onSubmit={handleUpdateEndorsement} className="space-y-2">
              <fieldset disabled={isSavingEdit} className="space-y-2">
              <label className="block text-xs text-cui-muted">
                Policy
                <select
                  required
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={editingEndorsement.policy_id}
                  onChange={(e) =>
                    setEditingEndorsement((prev) => {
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
                </select>
              </label>
              <label className="block text-xs text-cui-muted">
                Endorsement type
                <input
                  type="text"
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={editingEndorsement.type}
                  onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, type: e.target.value } : prev))}
                />
              </label>
              <label className="block text-xs text-cui-muted">
                Effective date
                <input
                  required
                  type="date"
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={editingEndorsement.effective_date}
                  onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, effective_date: e.target.value } : prev))}
                />
              </label>
              <label className="block text-xs text-cui-muted">
                Description
                <textarea
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={editingEndorsement.description || ''}
                  onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
                />
              </label>
              <label className="block text-xs text-cui-muted">
                Status
                <select
                  className="mt-1 w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                  value={editingEndorsement.status}
                  onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, status: e.target.value } : prev))}
                >
                  <option value="open">Open</option>
                  <option value="completed">Completed</option>
                </select>
              </label>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isSavingEdit ? 'Saving Changes...' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={closeEndorsementEditor}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
              </fieldset>
            </form>
          </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </SectionLayout>
  );
}
