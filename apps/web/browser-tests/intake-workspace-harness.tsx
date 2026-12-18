import { createRoot } from 'react-dom/client';
import IntakeRequestDialog from '../src/components/crm/IntakeRequestDialog';
import { WorkspaceNavigationProvider } from '../src/context/WorkspaceNavigationContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<WorkspaceNavigationProvider><IntakeRequestDialog onClose={() => {}} /></WorkspaceNavigationProvider>);
