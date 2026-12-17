import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import LeadOpportunities from '../src/components/crm/LeadOpportunities';
import '../src/app/globals.css';

function Harness(): JSX.Element {
  const [selected, setSelected] = useState('');
  const [owner, setOwner] = useState<'all' | 'mine'>('all');
  return <main><button type="button" onClick={() => setOwner('mine')}>My leads</button>
    <p>Opened: {selected}</p>
    <LeadOpportunities owner={owner} audience="all" refreshToken={0} onOpen={setSelected} />
  </main>;
}
const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<Harness />);
