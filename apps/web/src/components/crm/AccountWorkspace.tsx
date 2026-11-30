'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import MyAccountForm from './MyAccountForm';
import AccountSecurity from './AccountSecurity';
import AgentCommunicationSettings from './AgentCommunicationSettings';
import PersonalGmailConnectionSettings from './PersonalGmailConnectionSettings';
import PersonalSignature from './PersonalSignature';
import GoogleCalendarSettings from './GoogleCalendarSettings';
import PersonnelDocuments from './PersonnelDocuments';
import { workspaceFetch } from '../../lib/workspace-fetch';
import type { AccountData } from '../../lib/account-data';

const accountTabs = [['profile', 'Profile'], ['security', 'Security'], ['signature', 'Signature / Mailbox'], ['documents', 'Documents']] as const;
export type AccountTab = typeof accountTabs[number][0];
export default function AccountWorkspace({ initialTab, initialDocumentMember, mailboxMode, personalOnly = false, initialAccount = null }: { initialTab: AccountTab; initialDocumentMember?: string; mailboxMode: 'shared' | 'send_only' | 'disabled'; personalOnly?: boolean; initialAccount?: AccountData | null }): JSX.Element {
  const tabs = accountTabs;
  const [active, setActive] = useState(initialTab);
  const [visited, setVisited] = useState<Set<AccountTab>>(new Set(['profile', 'security', 'signature', 'documents', initialTab]));
  const currentTab = active;
  const router = useRouter();
  const pendingAccount = useRef<Promise<AccountData> | null>(null);
  const initialAccountRef = useRef(initialAccount);
  initialAccountRef.current = initialAccount;
  const loadInitialAccount = useCallback((): Promise<AccountData> => {
    if (initialAccountRef.current) return Promise.resolve(initialAccountRef.current);
    if (!pendingAccount.current) {
      const request = workspaceFetch<AccountData>('/api/account');
      pendingAccount.current = request;
      void request.then(
        () => { if (pendingAccount.current === request) pendingAccount.current = null; },
        () => { if (pendingAccount.current === request) pendingAccount.current = null; },
      );
    }
    return pendingAccount.current;
  }, []);
  useEffect(() => {
    setVisited((current) => new Set([...current, 'profile', 'security', 'signature', 'documents']));
  }, []);
  const select = (tab: AccountTab): void => {
    setActive(tab); setVisited((current) => new Set([...current, tab]));
    window.history.replaceState(null, '', `/account?tab=${tab}`);
  };
  return <div className="mx-auto max-w-5xl">
    <div role="tablist" aria-label="My Account sections" className="crm-tabs mb-5 flex-wrap">
      {tabs.map(([tab, label], index) => <button key={tab} role="tab" id={`account-tab-${tab}`}
        aria-controls={`account-panel-${tab}`} aria-selected={currentTab === tab} tabIndex={currentTab === tab ? 0 : -1}
        onClick={() => select(tab)} onKeyDown={(event) => {
          const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
          if (target === null) return;
          event.preventDefault(); select(tabs[target][0]); document.getElementById(`account-tab-${tabs[target][0]}`)?.focus();
        }} className="crm-tab">{personalOnly && tab === 'signature' ? 'Signature' : label}</button>)}
    </div>
    {tabs.map(([tab]) => <div key={tab} role="tabpanel" hidden={currentTab !== tab} id={`account-panel-${tab}`} aria-labelledby={`account-tab-${tab}`}>
      {visited.has(tab) || currentTab === tab ? tab === 'profile' ? <MyAccountForm loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} onSaved={() => router.refresh()} /> : tab === 'security' ? <AccountSecurity loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} /> : tab === 'documents' ? <PersonnelDocuments initialMember={initialDocumentMember} /> : personalOnly ? <PersonalSignature loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} /> : mailboxMode === 'shared'
        ? <div className="space-y-5"><PersonalSignature loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} /><AgentCommunicationSettings /><GoogleCalendarSettings /></div> : <div className="space-y-5"><PersonalSignature loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} /><PersonalGmailConnectionSettings /><GoogleCalendarSettings /></div> : null}
    </div>)}
  </div>;
}
