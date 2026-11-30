"use client";

import React, { useEffect, useRef, useState } from 'react';
import SectionLayout from '../../components/crm/SectionLayout';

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
      setIsCreating(false);
      return;
    }

    setShowNewEndorsement(false);
    setIsCreating(false);
    setNewEndorsement({
      policy_id: '',
      client_id: '',
      type: '',
      description: '',
      effective_date: '',
      status: 'open',
    });
    await fetchEndorsements();
  };

  const handleUpdateEndorsement = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!editingEndorsement) return;
    setIsSavingEdit(true);
    setError(null);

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
      setIsSavingEdit(false);
      return;
    }

    setIsSavingEdit(false);
    setEditingEndorsement(null);
    await fetchEndorsements();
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
          onClick={() => setShowNewEndorsement(true)}
          className="rounded-lg border border-cui-primary-hover bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover"
        >
          + New Endorsement
        </button>
      </div>

      {error ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}
      {loadError ? <div role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
        {loadError} <button type="button" className="underline" onClick={() => void fetchEndorsements()}>Retry</button>
      </div> : null}

        <div className="overflow-x-auto rounded-lg border border-cui-border bg-white shadow-sm">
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
                        className="mr-2 font-semibold text-cui-primary-strong hover:underline"
                        onClick={() => setEditingEndorsement(endorsement)}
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
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-cui-border bg-white p-4 shadow-xl">
            <h2 className="mb-3 text-lg font-bold text-cui-text">New Endorsement</h2>

            <form onSubmit={handleCreateEndorsement} className="space-y-2">
              <select
                required
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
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

              <select
                required
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={newEndorsement.type}
                onChange={(e) => setNewEndorsement((prev) => ({ ...prev, type: e.target.value }))}
              >
                <option value="">Endorsement Type</option>
                <option value="Address Change">Address Change</option>
                <option value="Vehicle Change">Vehicle Change</option>
                <option value="Driver Change">Driver Change</option>
                <option value="Coverage Change">Coverage Change</option>
              </select>

              <input
                required
                type="date"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={newEndorsement.effective_date}
                onChange={(e) => setNewEndorsement((prev) => ({ ...prev, effective_date: e.target.value }))}
              />

              <textarea
                placeholder="Description"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={newEndorsement.description}
                onChange={(e) => setNewEndorsement((prev) => ({ ...prev, description: e.target.value }))}
              />

              <button
                type="submit"
                disabled={isCreating}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isCreating ? 'Saving Endorsement...' : 'Save Endorsement'}
              </button>

              <button
                type="button"
                onClick={() => setShowNewEndorsement(false)}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {editingEndorsement ? (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-cui-border bg-white p-4 shadow-xl">
            <h2 className="mb-3 text-lg font-bold text-cui-text">Edit Endorsement</h2>
            <form onSubmit={handleUpdateEndorsement} className="space-y-2">
              <select
                required
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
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
              <input
                type="text"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingEndorsement.type}
                onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, type: e.target.value } : prev))}
              />
              <input
                required
                type="date"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingEndorsement.effective_date}
                onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, effective_date: e.target.value } : prev))}
              />
              <textarea
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingEndorsement.description || ''}
                onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
              />
              <select
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingEndorsement.status}
                onChange={(e) => setEditingEndorsement((prev) => (prev ? { ...prev, status: e.target.value } : prev))}
              >
                <option value="open">Open</option>
                <option value="completed">Completed</option>
              </select>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isSavingEdit ? 'Saving Changes...' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={() => setEditingEndorsement(null)}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </SectionLayout>
  );
}
