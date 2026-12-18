import { createRoot } from 'react-dom/client';
import DashboardPage from '../src/app/page';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<DashboardPage />);
