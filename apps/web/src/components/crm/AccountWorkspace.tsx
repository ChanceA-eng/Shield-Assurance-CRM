'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import MyAccountForm from './MyAccountForm';
import HomeAddress from './HomeAddress';
import AccountSecurity from './AccountSecurity';
import AgentCommunicationSettings from './AgentCommunicationSettings';
import PersonalGmailConnectionSettings from './PersonalGmailConnectionSettings';
import EmailBrandingWorkspace from './EmailBrandingWorkspace';
import GoogleCalendarSettings from './GoogleCalendarSettings';
import PersonnelDocuments from './PersonnelDocuments';
import { workspaceFetch } from '../../lib/workspace-fetch';
import type { AccountData } from '../../lib/account-data';

const accountTabs = [['profile', 'Profile'], ['signature', 'Email branding'], ['integrations', 'Integrations'], ['documents', 'Documents']] as const;
export type AccountTab = typeof accountTabs[number][0];
export default function AccountWorkspace({ initialTab, initialSecurity = false, mfaRequired = false, initialDocumentMember, mailboxMode, personalOnly = false, initialAccount = null }: { initialTab: AccountTab; initialSecurity?: boolean; mfaRequired?: boolean; initialDocumentMember?: string; mailboxMode: 'shared' | 'send_only' | 'disabled'; personalOnly?: boolean; initialAccount?: AccountData | null }): JSX.Element {
  const tabs = accountTabs;
  const [active, setActive] = useState(initialTab);
  const [visited, setVisited] = useState<Set<AccountTab>>(new Set([initialTab]));
  const [securityOpen, setSecurityOpen] = useState(initialSecurity);
  const [accountData, setAccountData] = useState(initialAccount);
  const [accountError, setAccountError] = useState('');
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
        (account) => { setAccountData(account); setAccountError(''); if (pendingAccount.current === request) pendingAccount.current = null; },
        () => { if (pendingAccount.current === request) pendingAccount.current = null; },
      );
    }
    return pendingAccount.current;
  }, []);
  useEffect(() => {
    if (personalOnly && mailboxMode === 'shared' && !initialAccount) {
      void loadInitialAccount().catch((failure: unknown) => setAccountError(failure instanceof Error ? failure.message : 'Your account could not be loaded.'));
    }
  }, [initialAccount, loadInitialAccount, mailboxMode, personalOnly]);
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
        }} className="crm-tab">{label}</button>)}
    </div>
    {tabs.map(([tab]) => <div key={tab} role="tabpanel" hidden={currentTab !== tab} id={`account-panel-${tab}`} aria-labelledby={`account-tab-${tab}`}>
      {visited.has(tab) || currentTab === tab ? tab === 'profile' ? <div className="space-y-4"><MyAccountForm loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} onSaved={() => router.refresh()} /><HomeAddress />
        <Dialog.Root open={securityOpen} onOpenChange={setSecurityOpen}><Dialog.Trigger asChild><button type="button" className="crm-button">Sign-in and security</button></Dialog.Trigger>
          <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-[70] bg-black/50" /><Dialog.Content className="fixed inset-x-4 top-1/2 z-[71] mx-auto max-h-[90vh] max-w-3xl -translate-y-1/2 overflow-y-auto rounded-xl bg-cui-panel p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-3"><Dialog.Title className="text-lg font-semibold">Sign-in and security</Dialog.Title><Dialog.Close className="crm-button">Close</Dialog.Close></div>
            <Dialog.Description className="sr-only">Manage your sign-in email and password.</Dialog.Description>
            <AccountSecurity loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} mfaRequired={mfaRequired} />
          </Dialog.Content></Dialog.Portal></Dialog.Root></div> : tab === 'documents' ? <PersonnelDocuments initialMember={initialDocumentMember} /> : tab === 'signature' ? <EmailBrandingWorkspace loadInitialAccount={loadInitialAccount} initialAccount={initialAccount} /> : <div className="space-y-5">
            {accountError ? <p role="alert" className="text-sm text-cui-danger">{accountError} <button type="button" className="underline" onClick={() => void loadInitialAccount().catch((failure: unknown) => setAccountError(failure instanceof Error ? failure.message : 'Your account could not be loaded.'))}>Retry</button></p> : null}
            {mailboxMode === 'shared' && (!personalOnly || accountData?.can_configure_sender) ? <AgentCommunicationSettings profileOnly={personalOnly} /> : null}
            {personalOnly || mailboxMode !== 'shared' ? <PersonalGmailConnectionSettings /> : null}<GoogleCalendarSettings /></div> : null}
    </div>)}
  </div>;
}
