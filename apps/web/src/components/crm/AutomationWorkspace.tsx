'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import BuiltInAutomationSettings from './BuiltInAutomationSettings';
import CustomWorkflowSettings from './CustomWorkflowSettings';
import AgencyOutreachSettings from './AgencyOutreachSettings';
import AutomationHealth from './AutomationHealth';
import SalesTemplateSettings from './SalesTemplateSettings';

const sections = [['rules', 'Rules'], ['sequences', 'Sequences'], ['templates', 'Sales templates'], ['sender', 'Sender'], ['runs', 'Runs']] as const;
export type AutomationSection = typeof sections[number][0];

export default function AutomationWorkspace({ section: requestedSection, active = true }: { section: AutomationSection; active?: boolean }): JSX.Element {
  const params = useSearchParams();
  const location = { section: requestedSection, custom: params.get('rules') === 'custom', rule: params.get('rule'), page: params.get('page') ?? '0' };
  const [savedLocation, setSavedLocation] = useState(location);
  if (active && (savedLocation.section !== location.section || savedLocation.custom !== location.custom
    || savedLocation.rule !== location.rule || savedLocation.page !== location.page)) setSavedLocation(location);
  const { section, custom, rule, page } = active ? location : savedLocation;
  return <div className="space-y-4">
    <nav aria-label="Automation sections" className="crm-tabs">
      {sections.map(([id, label]) => <a key={id} href={`/settings?tab=automation&section=${id}`}
        aria-current={section === id ? 'page' : undefined}
        className="crm-tab">{label}</a>)}
    </nav>
    {sections.map(([id]) => <div key={id} hidden={section !== id} className="space-y-4">
      {id === 'rules' ? <><nav aria-label="Rule types" className="flex gap-4 border-b border-cui-border text-sm">
        {[['built-in', 'Built-in rules'], ['custom', 'Custom rules']].map(([ruleId, label]) => <a key={ruleId}
          href={`/settings?tab=automation&section=rules&rules=${ruleId}`}
          aria-current={(custom ? ruleId === 'custom' : ruleId === 'built-in') ? 'page' : undefined}
          className={`border-b-2 pb-2 font-semibold ${(custom ? ruleId === 'custom' : ruleId === 'built-in') ? 'border-cui-primary text-cui-primary' : 'border-transparent text-cui-muted'}`}>{label}</a>)}
      </nav><div hidden={custom}><BuiltInAutomationSettings /></div><div hidden={!custom}><CustomWorkflowSettings selection={{ rule: rule || null, page }} /></div></> : null}
      {id === 'sequences' ? <><BuiltInAutomationSettings sequences /><AgencyOutreachSettings section="sending" /></> : null}
      {id === 'sender' ? <AgencyOutreachSettings section="sender" /> : null}
      {id === 'runs' ? <AutomationHealth active={active && section === 'runs'} /> : null}
      {id === 'templates' ? <SalesTemplateSettings showChooser /> : null}
    </div>)}
  </div>;
}
