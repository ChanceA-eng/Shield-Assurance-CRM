import { createRoot } from 'react-dom/client';
import InstantlyCampaignWorkspace from '../src/components/crm/InstantlyCampaignWorkspace';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing campaign workspace test root.');
createRoot(root).render(<WorkspaceNavigationProvider><InstantlyCampaignWorkspace /></WorkspaceNavigationProvider>);
