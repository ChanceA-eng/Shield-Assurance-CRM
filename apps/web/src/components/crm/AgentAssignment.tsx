'use client';
import { useEffect, useState } from 'react';
import type { RecordTarget } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';

type Slot = 'producer' | 'csr';
interface Team {
  can_assign: boolean;
  members: Array<{ user_id: string; email: string; team_name: string | null; active: boolean }>;
  agent_user_id?: string | null;
  csr_user_id?: string | null;
}

export default function AgentAssignment({ target }: { target: RecordTarget }): JSX.Element | null {
  const [team, setTeam] = useState<Team | null>(null);
  const [assigned, setAssigned] = useState<Record<Slot, string>>({ producer: '', csr: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void workspaceFetch<Team | null>(`/api/agency/assignment?record_type=${target.type}&record_id=${target.id}`)
      .then((data) => { if (active) {
        if (data) { setTeam(data); setAssigned({ producer: data.agent_user_id ?? '', csr: data.csr_user_id ?? '' }); }
        else setError('Assignment is unavailable. Try again or contact an administrator.');
      } })
      .catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Assignment unavailable.'); });
    return () => { active = false; };
  }, [target.id, target.type]);
  if (!team) return error ? <p className="text-xs text-cui-danger">{error}</p> : null;
  const change = (slot: Slot, userId: string): void => {
    setBusy(true); setError('');
    void workspaceFetch('/api/agency', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'assign', slot, record_type: target.type, record_id: target.id, user_id: userId || null }) })
      .then(() => setAssigned((current) => ({ ...current, [slot]: userId })))
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Assignment was not saved.'))
      .finally(() => setBusy(false));
  };
  const select = (slot: Slot, label: string): JSX.Element => <label className="block text-xs font-semibold text-cui-muted">{label}
    <select value={assigned[slot]} disabled={busy || !team.can_assign} className="ml-2 rounded border border-cui-border p-1.5 text-sm"
      onChange={(event) => change(slot, event.target.value)}>
      <option value="">{slot === 'producer' ? 'Unassigned' : 'No CSR'}</option>
      {team.members.filter((member) => member.active || member.user_id === assigned[slot]).map((member) =>
        <option key={member.user_id} value={member.user_id}>{member.team_name ? `${member.team_name} (${member.email})` : member.email}{member.active ? '' : ' (inactive)'}</option>)}
    </select>
  </label>;
  return <div className="space-y-2">
    {select('producer', 'Assigned producer')}
    {select('csr', 'CSR')}
    {error ? <span role="alert" className="block text-xs text-cui-danger">{error}</span> : null}
  </div>;
}
