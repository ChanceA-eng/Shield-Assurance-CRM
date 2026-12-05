import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import QuoteDocumentIntake from '../src/components/crm/QuoteDocumentIntake';
import QuoteOptionsPanel from '../src/components/crm/QuoteOptionsPanel';
import PolicyTermDetails from '../src/components/crm/PolicyTermDetails';
import PoliciesPage from '../src/app/policies/page';

function Harness(): JSX.Element {
  const [selected, setSelected] = useState('');
  if (new URLSearchParams(window.location.search).has('policy-page')) return <PoliciesPage />;
  if (new URLSearchParams(window.location.search).has('policy') || new URLSearchParams(window.location.search).has('policy-details')) {
    return <PolicyTermDetails clientId="d0b0cd9e-31fb-4a1e-99ab-cd33220adca5" record={{
      id: 'synthetic-policy', insured_name: 'Synthetic account', carrier: 'Example Mutual',
      confirmation_evidence: { confirmation: { file_id: 'synthetic-document',
        ...(new URLSearchParams(window.location.search).has('policy-details')
          ? { reviewed_details: { coverage_limits: 'Original term: $100,000' } } : {}) } },
    }} />;
  }
  if (new URLSearchParams(window.location.search).has('panel')) {
    return <QuoteOptionsPanel accountId="d0b0cd9e-31fb-4a1e-99ab-cd33220adca5"
      target={{ type: 'client', id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5' }} contact={{ full_name: 'Synthetic account' }} />;
  }
  return <>
    <QuoteDocumentIntake accountId="d0b0cd9e-31fb-4a1e-99ab-cd33220adca5"
      target={{ type: 'client', id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5' }}
      onProcessed={() => undefined} onUseSource={(source) => setSelected(source.fields.carrier?.values[0]?.value ?? '')} formOpen={false} />
    <output aria-label="Selected carrier">{selected}</output>
  </>;
}
const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<Harness />);
