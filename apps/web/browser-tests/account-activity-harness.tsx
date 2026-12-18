import { createRoot } from 'react-dom/client';
import AccountPage from '../src/app/clients/[clientId]/page';
import { NotificationProvider } from '../src/context/NotificationContext';
import { StaffWorkspaceProvider } from '../src/context/StaffWorkspaceContext';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<StaffWorkspaceProvider workspace="account" access={{ mode: 'legacy' }}>
  <NotificationProvider enabled={false}><WorkspaceNavigationProvider><AccountPage /></WorkspaceNavigationProvider></NotificationProvider>
</StaffWorkspaceProvider>);
