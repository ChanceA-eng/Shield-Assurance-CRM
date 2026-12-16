import { createRoot } from 'react-dom/client';
import RetentionPage from '../src/app/opportunities/page';
import GlobalSearch from '../src/components/crm/GlobalSearch';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<WorkspaceNavigationProvider><GlobalSearch /><RetentionPage /></WorkspaceNavigationProvider>);
