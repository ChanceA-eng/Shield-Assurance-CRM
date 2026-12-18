import { createRoot } from 'react-dom/client';
import NewLeadModal from '../src/app/leads/NewLeadModal';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing intake test root.');
createRoot(root).render(<WorkspaceNavigationProvider><NewLeadModal onClose={() => undefined} onCreated={() => undefined} onAccountCreated={() => undefined} /></WorkspaceNavigationProvider>);
