import { createRoot } from 'react-dom/client';
import LeadsPage from '../src/app/leads/page';
import { StaffWorkspaceProvider } from '../src/context/StaffWorkspaceContext';
import { NotificationProvider } from '../src/context/NotificationContext';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<StaffWorkspaceProvider workspace="full" access={{ mode: 'legacy' }}>
  <NotificationProvider enabled={false}><WorkspaceNavigationProvider><LeadsPage /></WorkspaceNavigationProvider></NotificationProvider>
</StaffWorkspaceProvider>);
