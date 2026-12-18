import { createRoot } from 'react-dom/client';
import SchedulerPage from '../src/app/scheduler/page';
import { NotificationProvider } from '../src/context/NotificationContext';
import ConversationAppointment from '../src/components/crm/ConversationAppointment';
import { StaffWorkspaceProvider } from '../src/context/StaffWorkspaceContext';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing calendar test root.');
const params = new URLSearchParams(location.search);
createRoot(root).render(<StaffWorkspaceProvider workspace="account" access={{ mode: 'restricted', grants: params.has('tasks') ? { 'tasks.view': 'self' } : {} }}><NotificationProvider enabled={false}>
  {new URLSearchParams(location.search).has('conversation')
    ? <div style={{ position: 'fixed', bottom: 32, left: 32 }}><ConversationAppointment target={{ type: 'lead', id: '50000000-0000-4000-8000-000000000005' }} name="Test contact" /></div>
    : <SchedulerPage />}
</NotificationProvider></StaffWorkspaceProvider>);
