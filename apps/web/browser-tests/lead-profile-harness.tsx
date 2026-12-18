import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import LeadWorkspace from '../src/app/leads/LeadWorkspace';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import { NotificationProvider } from '../src/context/NotificationContext';
import { StaffWorkspaceProvider } from '../src/context/StaffWorkspaceContext';
import { profileSamples } from './lead-profile-fixtures';
import '../src/app/globals.css';

function Harness(): JSX.Element {
  const sampleId = new URLSearchParams(location.search).get('sample');
  const [selected, setSelected] = useState(profileSamples.find((sample) => sample.lead.id === sampleId) ?? profileSamples[0]!);
  const [open, setOpen] = useState(true);
  return <StaffWorkspaceProvider workspace="full" access={{ mode: 'legacy' }}><NotificationProvider enabled={false}><WorkspaceNavigationProvider>
    <header style={{ height: 64, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 16px', background: '#ffffff', borderBottom: '1px solid #d8dbe0' }}>
      <div className="text-xs font-semibold text-cui-text">Local review<span className="block font-normal text-cui-muted">Sample data only</span></div>
      <select aria-label="Sample profile" className="crm-input !w-auto max-w-[65%]" value={selected.lead.id} onChange={(event) => {
        const sample = profileSamples.find((item) => item.lead.id === event.target.value);
        if (sample) { setSelected(sample); setOpen(true); }
      }}>{profileSamples.map((sample) => <option key={sample.lead.id} value={sample.lead.id}>{sample.label}</option>)}</select>
    </header>
    <main className="min-h-screen bg-cui-body p-8"><h1 className="text-2xl font-semibold text-cui-text">Lead workspace</h1>
      <p className="mt-2 text-sm text-cui-muted">Close the profile to select another sample.</p>
      <button className="crm-button mt-4" onClick={() => setOpen(true)}>Open sample profile</button></main>
    {open ? <LeadWorkspace key={selected.lead.id} lead={{ ...selected.lead, form_payload: null }} onClose={() => setOpen(false)} onChanged={() => {}} /> : null}
  </WorkspaceNavigationProvider></NotificationProvider></StaffWorkspaceProvider>;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing lead profile test root.');
createRoot(root).render(<Harness />);
