import { createRoot } from 'react-dom/client';
import InstantlyCampaignWorkspace from '../src/components/crm/InstantlyCampaignWorkspace';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing campaign workspace test root.');
const params = new URLSearchParams(window.location.search);
createRoot(root).render(<WorkspaceNavigationProvider><InstantlyCampaignWorkspace
  view={params.get('view') === 'builder' ? 'builder' : params.get('view') === 'detail' ? 'detail' : 'index'}
  campaignId={params.get('campaign') ?? undefined}
/></WorkspaceNavigationProvider>);
