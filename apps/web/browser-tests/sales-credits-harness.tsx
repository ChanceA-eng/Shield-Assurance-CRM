import { createRoot } from 'react-dom/client';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import SalesCreditsPage from '../src/app/sales-credits/page';
import '../src/app/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<PathnameContext.Provider value="/sales-credits"><SalesCreditsPage /></PathnameContext.Provider>);
