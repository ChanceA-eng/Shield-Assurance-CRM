import { createRoot } from 'react-dom/client';
import EmailBranding from '../src/components/crm/EmailBranding';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing branding test root.');
createRoot(root).render(<WorkspaceNavigationProvider><EmailBranding initialName="Taylor Agent" /></WorkspaceNavigationProvider>);
