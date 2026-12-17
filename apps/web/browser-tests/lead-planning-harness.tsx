import { createRoot } from 'react-dom/client';
import PipelineBoard from '../src/app/leads/PipelineBoard';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<PipelineBoard leads={[
  { id: 'one', full_name: 'Synthetic one', status: 'new', estimated_premium: 9000, forecast_premium: 1471.24, forecast_inferred: true, created_at: '2026-01-01' },
  { id: 'two', full_name: 'Synthetic two', status: 'new', estimated_premium: 5000, forecast_premium: null, created_at: '2026-01-01' },
]} taskDueByLead={{}} unreadByLead={{}} onStatusChange={async () => {}} onSelectLead={() => {}} />);
