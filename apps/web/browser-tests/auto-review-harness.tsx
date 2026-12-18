import { createRoot } from 'react-dom/client';
import PersonalAutoReadiness from '../src/components/crm/PersonalAutoReadiness';
import { StaffWorkspaceProvider } from '../src/context/StaffWorkspaceContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<StaffWorkspaceProvider workspace="account" access={{ mode: 'legacy' }}>
  <PersonalAutoReadiness target={{ type: 'lead', id: '11111111-1111-4111-8111-111111111111' }} active
    onReviewAssets={() => {}} onReviewDocuments={() => {}} />
</StaffWorkspaceProvider>);
