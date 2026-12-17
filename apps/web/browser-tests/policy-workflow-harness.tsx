import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import OpenLeadAssignment from '../src/components/crm/OpenLeadAssignment';
import PolicyCheckinDialog from '../src/components/crm/PolicyCheckinDialog';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

function Harness(): JSX.Element {
  const [checkin, setCheckin] = useState(false);
  const [assigned, setAssigned] = useState(false);
  const [saved, setSaved] = useState(false);
  return <WorkspaceNavigationProvider><main>
    <OpenLeadAssignment id="lead-one" name="Example Lead" onAssigned={() => setAssigned(true)} />
    <button type="button" onClick={() => setCheckin(true)}>Open check-in</button>
    {assigned ? <p>Assignment saved</p> : null}
    {saved ? <p>Check-in saved</p> : null}
    {checkin ? <PolicyCheckinDialog taskId="task-one" timeZone="America/Phoenix"
      onClose={() => setCheckin(false)} onSaved={async () => setSaved(true)} /> : null}
  </main></WorkspaceNavigationProvider>;
}
const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<Harness />);
