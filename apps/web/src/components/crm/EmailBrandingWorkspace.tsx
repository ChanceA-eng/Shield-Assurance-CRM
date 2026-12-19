'use client';

import { useState } from 'react';
import type { AccountData, LoadInitialAccount } from '../../lib/account-data';
import PersonalSignature from './PersonalSignature';
import EmailBranding from './EmailBranding';

export default function EmailBrandingWorkspace({ loadInitialAccount, initialAccount }: {
  loadInitialAccount: LoadInitialAccount; initialAccount?: AccountData | null;
}): JSX.Element {
  const [section, setSection] = useState<'signature' | 'banner'>('signature');
  return <div className="space-y-4">
    <nav className="crm-tabs w-fit" aria-label="Email branding sections">
      <button type="button" className="crm-tab" aria-pressed={section === 'signature'} onClick={() => setSection('signature')}>Signature</button>
      <button type="button" className="crm-tab" aria-pressed={section === 'banner'} onClick={() => setSection('banner')}>Email banner</button>
    </nav>
    <div hidden={section !== 'signature'}><PersonalSignature loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} /></div>
    <div hidden={section !== 'banner'}><EmailBranding initialName={initialAccount?.full_name ?? ''} /></div>
  </div>;
}
