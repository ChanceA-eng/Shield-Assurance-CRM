'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { CRM_WORKFLOW_ACTIONS, CRM_WORKFLOW_EVENTS, parseWorkflowRule, validateWorkflowDefinition,
  type CrmWorkflowDefinition, type CrmWorkflowRule } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { formatArizonaDateTime } from '../../lib/arizona-time';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';

interface RuleData {
  items: CrmWorkflowRule[]; selected_rule: CrmWorkflowRule | null; total: number; page: number; page_size: number;
  members: Array<{ user_id: string; email: string; role: string }>;
  templates: Array<{ id: string; name: string; revision: number }>;
  email_schema_ready: boolean;
  scheduled_email_schema_ready: boolean;
  history: Array<{ revision: number; recorded_at: string }>;
  executions: Array<{ id: string; rule_id: string; rule_revision: number; status: string; finished_at: string | null; error: string | null }>;
}
interface WorkflowBacklogPreview {
  rule_id: string; rule_revision: number; event: string; action_type: string;
  eligible_count: number; fingerprint: string; batch_limit: number; may_use_ai: boolean;
}
interface WorkflowBacklogResult { queued_count: number; skipped_count: number; remaining_count: number; rule_revision: number; preview_only: false }
const blank = (): CrmWorkflowDefinition => ({ schema_version: 1, name: '', event: 'lead.created', active: false,
  conditions: { sources: [], stages: [], statuses: [], lines: [], assignee: null },
  action: { type: 'create_task', content: '', delay_minutes: 0, priority: 'medium', assignee: null } });
const eventNames: Record<CrmWorkflowDefinition['event'], string> = {
  'lead.created': 'Lead created', 'lead.stage_changed': 'Pipeline stage changed', 'website.submitted': 'Website submission',
  'message.received': 'Incoming email or text', 'service.changed': 'Service request created or status changed',
  'policy.changed': 'Policy created, status or renewal date changed', 'renewal.milestone': 'Renewal milestone reached',
  'reminder.due': 'Reminder due', 'outreach.drafted': 'Outreach draft created', 'outreach.accepted': 'Outreach accepted for delivery',
  'outreach.blocked': 'Outreach delivery blocked or uncertain',
  'schedule.once': 'Specific date', 'schedule.annual': 'Every year', 'schedule.birthday': 'Contact birthday',
};
const actionNames: Record<CrmWorkflowDefinition['action']['type'], string> = {
  create_task: 'Create task', notify: 'Agency notification', create_note: 'Add account or lead note',
  enroll_sequence: 'Enroll in outreach - no first draft', draft_sequence: 'Enroll and draft - manual approval',
  assign_lead: 'Assign an unassigned lead', update_lead_stage: 'Update lead stage', add_tag: 'Add tag to lead or account',
  send_website_email: 'Send a template email',
  send_lead_email: 'Send a template email',
  send_scheduled_email: 'Send a template email',
};
const control = 'crm-input h-9 max-sm:h-11';
const button = 'h-9 rounded border border-cui-border px-3 text-sm font-semibold text-cui-primary disabled:opacity-50 max-sm:h-11';
const listFields = [['sources', 'Sources'], ['stages', 'Pipeline stages'], ['statuses', 'Record statuses'], ['lines', 'Lines of business']] as const;
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const backlogEvents: CrmWorkflowDefinition['event'][] = ['lead.created', 'lead.stage_changed', 'website.submitted'];
function actionAllowed(type: CrmWorkflowDefinition['action']['type'], event: CrmWorkflowDefinition['event']): boolean {
  if (event === 'schedule.once' || event === 'schedule.annual' || event === 'schedule.birthday') return type === 'send_scheduled_email';
  if (type === 'send_scheduled_email') return false;
  if (type === 'send_website_email') return event === 'website.submitted';
  if (type === 'send_lead_email') return event === 'lead.created' || event === 'lead.stage_changed';
  return !['enroll_sequence', 'draft_sequence', 'assign_lead', 'update_lead_stage'].includes(type)
    || backlogEvents.includes(event);
}

export default function CustomWorkflowSettings({ selection }: { selection?: { rule: string | null; page: string } } = {}): JSX.Element {
  const params = useSearchParams();
  const selectedId = selection ? selection.rule : params.get('rule');
  const page = selection ? selection.page : params.get('page') ?? '0';
  const [data, setData] = useState<RuleData | null>(null);
  const [selected, setSelected] = useState<CrmWorkflowRule | null>(null);
  const [draft, setDraft] = useState<CrmWorkflowDefinition>(blank);
  const [lists, setLists] = useState<Record<typeof listFields[number][0] | 'tags', string>>({ sources: '', stages: '', statuses: '', lines: '', tags: '' });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [backlog, setBacklog] = useState<WorkflowBacklogPreview | null>(null);
  const install = (rule: CrmWorkflowRule | null): void => {
    const definition = rule?.definition ?? blank();
    setSelected(rule); setDraft(definition); setDirty(false);
    setBacklog(null);
    setLists({ sources: definition.conditions.sources.join(', '), stages: definition.conditions.stages.join(', '),
      statuses: definition.conditions.statuses.join(', '), lines: definition.conditions.lines.join(', '), tags: definition.conditions.tags?.join(', ') ?? '' });
  };
  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    const query = new URLSearchParams({ page });
    if (selectedId) query.set('rule', selectedId);
    const result = await workspaceFetch<RuleData>(`/api/settings/automation/rules?${query}`, { signal });
    setData(result); install(result.selected_rule); setError('');
  }, [page, selectedId]);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void load(controller.signal).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Custom rules could not load.');
    });
    return () => controller.abort();
  }, [load]);
  useUnsavedChanges(dirty);
  const edit = (definition: CrmWorkflowDefinition): void => { setDraft(definition); setDirty(true); setNotice(''); };
  const reload = async (): Promise<void> => {
    if (dirty && !window.confirm('Reload the saved rule and discard your unsaved changes?')) return;
    setBusy(true); setNotice('');
    try { await load(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Rule could not reload.'); }
    finally { setBusy(false); }
  };
  const save = async (): Promise<void> => {
    setBusy(true); setError(''); setNotice('');
    try {
      const values = (value: string): string[] => value.trim() ? value.split(',').map((part) => part.trim()) : [];
      const definition = validateWorkflowDefinition({ ...draft, conditions: { ...draft.conditions,
        sources: values(lists.sources), stages: values(lists.stages), statuses: values(lists.statuses), lines: values(lists.lines),
        ...(['send_website_email', 'send_lead_email', 'send_scheduled_email'].includes(draft.action.type) && lists.tags.trim() ? { tags: values(lists.tags) } : { tags: undefined }) } });
      const saved = parseWorkflowRule(await workspaceFetch<unknown>('/api/settings/automation/rules', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule_id: selected?.id ?? null, expected_revision: selected?.revision ?? 0, definition }),
      }));
      install(saved);
      const query = new URLSearchParams({ page, rule: saved.id });
      window.history.replaceState(null, '', `/settings?tab=automation&section=rules&rules=custom&${query}`);
      setNotice(`"${saved.definition.name}" saved - revision ${saved.revision}. ${saved.definition.active ? 'New events only.' : 'Paused.'}`);
      if (selectedId === saved.id) setData(await workspaceFetch<RuleData>(`/api/settings/automation/rules?${query}`));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Rule could not save.'); }
    finally { setBusy(false); }
  };
  const previewBacklog = async (): Promise<void> => {
    if (!selected || dirty) return;
    setBusy(true); setError(''); setNotice(''); setBacklog(null);
    try {
      const result = await workspaceFetch<WorkflowBacklogPreview>(`/api/settings/automation/rules/backlog?rule=${encodeURIComponent(selected.id)}`);
      if (result.rule_id !== selected.id || result.rule_revision !== selected.revision || !Number.isSafeInteger(result.eligible_count)
        || !/^[0-9a-f]{32}$/.test(result.fingerprint)) throw new Error('Backlog preview changed or returned invalid eligibility. Reload the rule.');
      setBacklog(result);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Backlog preview could not load.'); }
    finally { setBusy(false); }
  };
  const queueBacklog = async (): Promise<void> => {
    if (!selected || !backlog || dirty || backlog.rule_id !== selected.id || backlog.rule_revision !== selected.revision) return;
    const batchSize = Math.min(backlog.eligible_count, backlog.batch_limit);
    const action = backlog.action_type === 'draft_sequence'
      ? 'A later, separately confirmed Custom Rules run may use AI to draft outreach, and any draft requires manual approval.'
      : backlog.action_type === 'enroll_sequence'
        ? 'A later, separately confirmed Custom Rules run may enroll consented leads; it will not create a first draft.'
        : 'A later, separately confirmed Custom Rules run may create the configured internal work.';
    if (!window.confirm(`Queue up to ${batchSize} of ${backlog.eligible_count} matching existing records for "${selected.definition.name}"? This only queues work; it does not create tasks, notes, notifications, enrollments, drafts, or send messages now. ${action}`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await workspaceFetch<WorkflowBacklogResult>('/api/settings/automation/rules/backlog', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule_id: selected.id, expected_revision: backlog.rule_revision,
          eligible_count: backlog.eligible_count, fingerprint: backlog.fingerprint, confirmed: true }),
      });
      if (result.preview_only !== false || result.rule_revision !== selected.revision
        || !Number.isInteger(result.queued_count) || !Number.isInteger(result.remaining_count)) {
        throw new Error('Backlog queue result could not be verified. Reload the rule before continuing.');
      }
      setBacklog(null);
      setNotice(`Queued ${result.queued_count} existing record${result.queued_count === 1 ? '' : 's'}; ${result.remaining_count} remain for another preview. Work stays held until you explicitly run Custom Rules.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Backlog could not be queued.'); }
    finally { setBusy(false); }
  };
  const href = (nextPage: number, rule?: string): `/settings?${string}` => `/settings?tab=automation&section=rules&rules=custom&page=${nextPage}${rule ? `&rule=${rule}` : ''}`;
  return <div className="space-y-3">
    {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
    {notice ? <p role="status" className="text-sm text-cui-text">{notice}</p> : null}
    {!data ? <div className="flex items-center gap-3"><p className="text-sm text-cui-muted">{error ? 'Rules unavailable.' : '—'}</p>
      {error ? <button className={button} disabled={busy} onClick={() => void reload()}>Retry loading</button> : null}</div> : <>
      <div className="grid gap-4 lg:grid-cols-[minmax(220px,1fr)_minmax(0,1.7fr)]">
        <Card className="min-w-0"><CardHeader className="flex items-center justify-between gap-2">Custom rules
          <button className={button} disabled={busy} onClick={() => {
            if (dirty && !window.confirm('Discard unsaved changes and create a new rule?')) return;
            install(null); setNotice(''); setError('');
            window.history.replaceState(null, '', href(data.page));
          }}>New rule</button>
        </CardHeader><CardBody className="p-0">
          {data.items.length ? <ul>{data.items.map((rule) => <li key={rule.id} className="border-b border-cui-border last:border-0">
            <a href={href(data.page, rule.id)} aria-current={selected?.id === rule.id ? 'page' : undefined}
              className={`flex items-start justify-between gap-2 px-3 py-3 text-sm ${selected?.id === rule.id ? 'bg-cui-primary/5' : 'hover:bg-cui-body/30'}`}>
              <span className="min-w-0 break-words"><span className="font-semibold">{rule.definition.name}</span><span className="mt-1 block text-xs text-cui-muted">{eventNames[rule.definition.event]}</span></span>
              <span className={`rounded px-2 py-0.5 text-xs ${rule.definition.active ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600'}`}>{rule.definition.active ? 'On' : 'Paused'}</span>
            </a>
          </li>)}</ul> : <p className="p-3 text-sm text-cui-muted">No custom rules. Create one to start.</p>}
          {data.total > data.page_size ? <div className="flex items-center justify-between gap-2 border-t border-cui-border p-3 text-sm">
            {data.page > 0 ? <a href={href(data.page - 1, selected?.id)} className="text-cui-primary">Previous</a> : <span />}
            <span>Page {data.page + 1} of {Math.ceil(data.total / data.page_size)}</span>
            {(data.page + 1) * data.page_size < data.total ? <a href={href(data.page + 1, selected?.id)} className="text-cui-primary">Next</a> : <span />}
          </div> : null}
        </CardBody></Card>
        <Card className="min-w-0"><CardHeader>{selected ? 'Edit rule' : 'New rule'}</CardHeader><CardBody className="space-y-4 py-3">
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-cui-muted">Rule name<input className={`${control} mt-1`} maxLength={100}
                value={draft.name} onChange={(event) => edit({ ...draft, name: event.target.value })} /></label>
              <label className="flex items-center gap-2 self-end py-2 text-sm font-medium"><input type="checkbox" checked={draft.active}
                onChange={(event) => edit({ ...draft, active: event.target.checked })} />Enabled</label>
              <label className="text-xs font-semibold text-cui-muted">When<select className={`${control} mt-1`} value={draft.event}
                onChange={(event) => {
                  const value = CRM_WORKFLOW_EVENTS.find((value) => value === event.target.value);
                  if (!value) return;
                  const next = { ...draft, event: value };
                  if (value === 'schedule.once' || value === 'schedule.annual' || value === 'schedule.birthday') {
                    next.schedule = { date: '', time: '09:00' };
                    next.action = { type: 'send_scheduled_email', content: '', delay_minutes: 0, priority: 'medium', assignee: null };
                  } else {
                    delete next.schedule;
                    if (!actionAllowed(draft.action.type, value)) next.action = { type: 'create_task', content: '', delay_minutes: 0, priority: 'medium', assignee: null };
                  }
                  edit(next);
                }}>{CRM_WORKFLOW_EVENTS.map((value) => <option key={value} value={value}>{eventNames[value]}</option>)}</select></label>
              <label className="text-xs font-semibold text-cui-muted">Then<select className={`${control} mt-1`} value={draft.action.type}
                onChange={(event) => {
                  const type = CRM_WORKFLOW_ACTIONS.find((type) => type === event.target.value);
                  if (type) edit({ ...draft, action: { type, content: '',
                    delay_minutes: 0, priority: 'medium', assignee: null } });
                }}>{CRM_WORKFLOW_ACTIONS.filter((type) => actionAllowed(type, draft.event))
                  .map((value) => <option key={value} value={value}>{actionNames[value]}</option>)}</select></label>
            </div>
            {draft.schedule ? <div className="grid gap-3 sm:grid-cols-2">
              {draft.event === 'schedule.birthday' ? <p className="self-end text-xs text-cui-muted">Uses the contact's recorded date of birth.</p>
                : draft.event === 'schedule.annual' ? <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-semibold text-cui-muted">Month
                  <select className={`${control} mt-1`} value={draft.schedule.date.slice(0, 2)}
                    onChange={(event) => {
                      if (draft.schedule) edit({ ...draft, schedule: { ...draft.schedule,
                        date: event.target.value ? `${event.target.value}-01` : '' } });
                    }}>
                    <option value="">Choose month</option>
                    {months.map((month, index) => <option key={month} value={String(index + 1).padStart(2, '0')}>{month}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-cui-muted">Day
                  <select className={`${control} mt-1`} disabled={!draft.schedule.date} value={draft.schedule.date.slice(3)}
                    onChange={(event) => {
                      if (draft.schedule) edit({ ...draft, schedule: { ...draft.schedule,
                        date: `${draft.schedule.date.slice(0, 2)}-${event.target.value}` } });
                    }}>
                    {Array.from({ length: draft.schedule.date ? new Date(Date.UTC(2000, Number(draft.schedule.date.slice(0, 2)), 0)).getUTCDate() : 0 },
                      (_, index) => String(index + 1).padStart(2, '0')).map((day) => <option key={day} value={day}>{Number(day)}</option>)}
                  </select>
                </label>
              </div> : <label className="text-xs font-semibold text-cui-muted">Send date
                <input type="date" className={`${control} mt-1`}
                  value={draft.schedule.date}
                  onChange={(event) => { if (draft.schedule) edit({ ...draft, schedule: { ...draft.schedule, date: event.target.value } }); }} />
              </label>}
              <label className="text-xs font-semibold text-cui-muted">Time in Arizona
                <input type="time" className={`${control} mt-1`} value={draft.schedule.time}
                  onChange={(event) => { if (draft.schedule) edit({ ...draft, schedule: { ...draft.schedule, time: event.target.value } }); }} />
              </label>
              <p className="text-xs text-cui-muted sm:col-span-2">Emails send in batches while the scheduler runs. Missed start times are skipped.{draft.event !== 'schedule.once' ? ' February 29 runs only in leap years.' : ''}</p>
            </div> : null}
            <details><summary className="cursor-pointer text-sm font-semibold text-cui-primary">Conditions</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">{listFields.map(([key, label]) => <label key={key} className="text-xs font-semibold text-cui-muted">{label}
                <input className={`${control} mt-1`} value={lists[key]} placeholder={`Any ${label.toLowerCase()}`}
                  onChange={(event) => { setLists({ ...lists, [key]: event.target.value }); setDirty(true); setNotice(''); }} />
              </label>)}
                <label className="text-xs font-semibold text-cui-muted">Assigned member<select className={`${control} mt-1`} value={draft.conditions.assignee ?? ''}
                  onChange={(event) => edit({ ...draft, conditions: { ...draft.conditions, assignee: event.target.value || null } })}>
                  <option value="">Any member or unassigned</option>{data.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.email} ({member.role})</option>)}
                </select></label>
              </div>
            </details>
            {['create_task', 'notify', 'create_note', 'add_tag'].includes(draft.action.type) ? <div className="text-xs text-cui-muted">
              <label htmlFor="workflow-action-content" className="font-semibold">{draft.action.type === 'create_task' ? 'Task title' : draft.action.type === 'notify' ? 'Notification' : draft.action.type === 'add_tag' ? 'Tag' : 'Note'}</label>
              <textarea id="workflow-action-content" aria-describedby={draft.action.type === 'add_tag' ? undefined : 'workflow-action-hint'} rows={draft.action.type === 'create_task' ? 2 : 3}
                className="mt-1 block w-full rounded border border-cui-border p-2 text-sm font-normal text-cui-text"
                maxLength={draft.action.type === 'create_task' ? 240 : draft.action.type === 'notify' ? 500 : draft.action.type === 'add_tag' ? 100 : 2000} value={draft.action.content}
                onChange={(event) => edit({ ...draft, action: { ...draft.action, content: event.target.value } })} />
              {draft.action.type !== 'add_tag' ? <p id="workflow-action-hint" className="mt-1">{'Use {{name}} for the account or lead name.'}</p> : null}
            </div> : null}
            {draft.action.type === 'assign_lead' ? <label className="block text-xs font-semibold text-cui-muted">Assign to
              <select className={`${control} mt-1`} value={draft.action.assignee ?? ''}
                onChange={(event) => edit({ ...draft, action: { ...draft.action, assignee: event.target.value || null } })}>
                <option value="">Choose a member</option>{data.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.email} ({member.role})</option>)}
              </select><span className="mt-1 block font-normal">Existing assignments are not changed.</span>
            </label> : null}
            {draft.action.type === 'update_lead_stage' ? <label className="block text-xs font-semibold text-cui-muted">Lead stage
              <select className={`${control} mt-1`} value={draft.action.content}
                onChange={(event) => edit({ ...draft, action: { ...draft.action, content: event.target.value } })}>
                <option value="">Choose a stage</option><option value="new">New</option><option value="contacted">Contacted</option><option value="quoted">Quoted</option>
              </select>
            </label> : null}
            {['send_website_email', 'send_lead_email', 'send_scheduled_email'].includes(draft.action.type) ? <><label className="block text-xs font-semibold text-cui-muted">Email template
              <select className={`${control} mt-1`} value={draft.action.content}
                onChange={(event) => edit({ ...draft, action: { ...draft.action, content: event.target.value } })}>
                <option value="">Choose a template</option>
                {draft.action.content && !data.templates.some((template) => `${template.id}:${template.revision}` === draft.action.content
                  || `${template.id}:latest` === draft.action.content)
                  ? <option value={draft.action.content}>Template changed - choose it again</option> : null}
                {draft.action.content && data.templates.some((template) => `${template.id}:${template.revision}` === draft.action.content)
                  ? <option value={draft.action.content}>{data.templates.find((template) => `${template.id}:${template.revision}` === draft.action.content)?.name} (pinned version)</option> : null}
                {data.templates.map((template) => <option key={template.id} value={`${template.id}:latest`}>{template.name}</option>)}
              </select><span className="mt-1 block font-normal">New selections use the latest saved template. Unsubscribes are honored.</span>
            </label><label className="block text-xs font-semibold text-cui-muted">Audience tags
              <input className={`${control} mt-1`} value={lists.tags} placeholder="All contacts"
                onChange={(event) => { setLists({ ...lists, tags: event.target.value }); setDirty(true); setNotice(''); }} />
              <span className="mt-1 block font-normal">Separate tags with commas. Recipients must have every listed tag when the rule runs.</span>
            </label>{!data.email_schema_ready ? <p role="status" className="text-sm text-cui-danger">
              Apply database migrations 20261211100000 and 20261211110000 before saving new email rules.
            </p> : null}{draft.action.type === 'send_scheduled_email' && !data.scheduled_email_schema_ready ? <p role="status" className="text-sm text-cui-danger">
              Apply database migration 20261211120000_scheduled_email_workflows before saving scheduled rules.
            </p> : null}</> : null}
            {draft.action.type === 'create_task' ? <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-cui-muted">Due after - minutes<input className={`${control} mt-1`} type="number" min={0} max={10080} step={1}
                value={Number.isNaN(draft.action.delay_minutes) ? '' : draft.action.delay_minutes}
                onChange={(event) => edit({ ...draft, action: { ...draft.action, delay_minutes: event.target.valueAsNumber } })} /></label>
              <label className="text-xs font-semibold text-cui-muted">Priority<select className={`${control} mt-1`} value={draft.action.priority}
                onChange={(event) => {
                  const priority = event.target.value;
                  if (priority === 'low' || priority === 'medium' || priority === 'high') edit({ ...draft, action: { ...draft.action, priority } });
                }}>{['low', 'medium', 'high'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <label className="text-xs font-semibold text-cui-muted">Task assignee<select className={`${control} mt-1`} value={draft.action.assignee ?? ''}
                onChange={(event) => edit({ ...draft, action: { ...draft.action, assignee: event.target.value || null } })}>
                <option value="">Unassigned</option>{data.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.email} ({member.role})</option>)}
              </select></label>
            </div> : null}
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <button className="h-9 rounded bg-cui-primary px-3 text-sm font-semibold text-white disabled:opacity-50 max-sm:h-11" disabled={busy || !dirty
              || (!data.email_schema_ready && (draft.action.type === 'send_lead_email'
                || draft.action.type === 'send_scheduled_email'
                || (draft.action.type === 'send_website_email' && (draft.action.content.endsWith(':latest') || Boolean(lists.tags.trim())))))
              || (draft.action.type === 'send_scheduled_email' && !data.scheduled_email_schema_ready)}
              onClick={() => void save()}>Save rule</button>
            <button className={button} disabled={busy} onClick={() => void reload()}>Reload saved rule</button>
            {selected ? <span className="text-xs text-cui-muted">Revision {selected.revision}</span> : null}
          </div>
          {selected && selected.definition.active && !['send_website_email', 'send_lead_email', 'send_scheduled_email'].includes(selected.definition.action.type) && backlogEvents.includes(selected.definition.event) ? <section className="space-y-2 rounded border border-cui-border bg-cui-body/20 p-3" aria-label="Existing record backlog">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="text-sm font-semibold">Existing records</h3>
                <p className="text-xs text-cui-muted">Future events are automatic. Existing leads and unhandled website submissions require a separate preview and explicit queue action.</p></div>
              <button className={button} disabled={busy || dirty} onClick={() => void previewBacklog()}>Preview backlog</button>
            </div>
            {backlog ? <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cui-border pt-2">
              <p className="text-sm">{backlog.eligible_count} eligible; queue up to {Math.min(backlog.eligible_count, backlog.batch_limit)} in this batch.
                {backlog.may_use_ai ? ' The later explicit run may use AI; any generated draft requires approval.' : ' No AI or message sending occurs when queuing.'}</p>
              <button className="h-9 rounded bg-cui-primary px-3 text-sm font-semibold text-white disabled:opacity-50 max-sm:h-11"
                disabled={busy || backlog.eligible_count === 0} onClick={() => void queueBacklog()}>Queue backlog</button>
            </div> : null}
          </section> : null}
          {data.history.length ? <details><summary className="cursor-pointer text-sm font-semibold text-cui-primary">Revision history</summary>
            <ul className="mt-2 space-y-1 text-xs text-cui-muted">{data.history.map((version) => <li key={version.revision}>Revision {version.revision} - {formatArizonaDateTime(version.recorded_at)} AZ</li>)}</ul>
          </details> : null}
        </CardBody></Card>
      </div>
      <Card><CardHeader>Recent rule executions</CardHeader><CardBody className="overflow-x-auto p-0">
        {data.executions.length ? <table className="w-full text-left text-sm"><thead className="bg-cui-body/40 text-xs text-cui-muted"><tr>
          <th className="px-3 py-2">Rule</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Finished - AZ</th></tr></thead>
          <tbody>{data.executions.map((run) => <tr key={run.id} className="border-t border-cui-border">
            <td className="px-3 py-2"><a href={href(data.page, run.rule_id)} className="text-cui-primary">{data.items.find((rule) => rule.id === run.rule_id)?.definition.name ?? 'View rule'}</a>
              <span className="ml-2 text-xs text-cui-muted">v{run.rule_revision}</span></td>
            <td className="px-3 py-2">{run.status}{run.error ? <p className="mt-1 text-xs text-cui-danger">{run.error}</p> : null}</td>
            <td className="px-3 py-2 text-xs text-cui-muted">{run.finished_at ? formatArizonaDateTime(run.finished_at) : 'Pending'}</td>
          </tr>)}</tbody></table> : <p className="p-3 text-sm text-cui-muted">No executions recorded.</p>}
      </CardBody></Card>
    </>}
  </div>;
}
