import { createRoot } from 'react-dom/client';
import AgentPerformanceReport from '../src/components/crm/AgentPerformanceReport';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<AgentPerformanceReport range="mtd" carrier="Carrier" onAccessChange={() => {}} />);
