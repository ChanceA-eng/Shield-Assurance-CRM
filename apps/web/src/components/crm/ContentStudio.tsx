'use client';

import { useCallback, useState } from 'react';
import type { AccountData } from '../../lib/account-data';
import { workspaceFetch } from '../../lib/workspace-fetch';
import PersonalSignature from './PersonalSignature';
import SalesTemplateSettings from './SalesTemplateSettings';

export default function ContentStudio(): JSX.Element {
  const [section, setSection] = useState<'templates' | 'signature'>('templates');
  const [visitedSignature, setVisitedSignature] = useState(false);
  const loadAccount = useCallback(() => workspaceFetch<AccountData>('/api/account'), []);

  return <div className="space-y-4">
    <div role="group" aria-label="Content Studio sections" className="crm-tabs">
      <button type="button" className="crm-tab" aria-pressed={section === 'templates'} onClick={() => setSection('templates')}>Templates</button>
      <button type="button" className="crm-tab" aria-pressed={section === 'signature'} onClick={() => {
        setVisitedSignature(true); setSection('signature');
      }}>My signature</button>
    </div>
    <div hidden={section !== 'templates'}><SalesTemplateSettings /></div>
    {visitedSignature ? <div hidden={section !== 'signature'}>
      <PersonalSignature loadInitialAccount={loadAccount} />
    </div> : null}
  </div>;
}
