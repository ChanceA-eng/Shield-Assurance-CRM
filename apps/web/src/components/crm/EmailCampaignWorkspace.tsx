'use client';

import Link from 'next/link';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Check, CircleAlert, Copy, Eye, FileText, LayoutTemplate,
  Mail, Plus, Send, Settings, Users,
} from 'lucide-react';
import { DEFAULT_EMAIL_DESIGN, type SalesTemplate } from '@crm/shared';
import SectionLayout from './SectionLayout';
import EmailDesignPreview from './EmailDesignPreview';
import InfoHint from '../ui/InfoHint';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { workspaceFetch } from '../../lib/workspace-fetch';
import type {
  EmailCampaignAction, EmailCampaignClassification, EmailCampaignDraft, EmailCampaignFilter, EmailCampaignMessage,
  EmailCampaignProvider, EmailCampaignStopConditions, EmailCampaignTrigger,
} from '../../lib/email-campaigns';
import TemplateCanvasEditor from './TemplateCanvasEditor';

interface CampaignLead {
  id: string;
  kind?: 'lead' | 'client';
  full_name: string;
  email: string;
  company?: string | null;
  status: string;
}

type AudienceKind = 'all' | 'lead' | 'client';

const recipientId = (message: { leadId?: string | null; clientId?: string | null }): string => message.leadId ?? message.clientId ?? '';

interface CampaignResponse {
  campaigns: EmailCampaignDraft[];
  eligibleLeads: CampaignLead[];
  providerReadiness: { resend: boolean; gmail: boolean };
}

type View = 'index' | 'builder' | 'detail';
type BuilderStep = 'audience' | 'content' | 'schedule' | 'review';

const builderSteps: Array<{ id: BuilderStep; label: string; icon: typeof Users }> = [
  { id: 'audience', label: 'Audience', icon: Users },
  { id: 'content', label: 'Content', icon: LayoutTemplate },
  { id: 'schedule', label: 'Schedule', icon: Settings },
  { id: 'review', label: 'Review', icon: Eye },
];

const statusFilters = ['all', 'draft', 'scheduled', 'active', 'completed'] as const;
const providerLabels: Record<EmailCampaignProvider, string> = {
  gmail: 'My Gmail', resend: 'Agency email',
};
const triggerLabels: Record<EmailCampaignTrigger['type'], string> = {
  manual: 'Manual audience', new_lead: 'New lead', stage_change: 'Lead stage changes',
  birthday: 'Birthday', holiday: 'Holiday',
};

function campaignSenderAccounts(value: string): string[] {
  return [...new Set(value.split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter(Boolean))];
}

function blankTemplate(): SalesTemplate {
  return {
    id: `campaign_blank_${crypto.randomUUID().replace(/-/g, '')}`,
    name: 'Blank email', category: 'First contact', subject: '', email_body: '', sms_body: ' ',
    archived: false, revision: 0, builtin: false, email_design: DEFAULT_EMAIL_DESIGN,
  };
}

function statusLabel(status: string): string {
  if (status === 'ready') return 'Ready';
  if (status === 'setup_failed') return 'Needs attention';
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
}

export default function EmailCampaignWorkspace({ view = 'index', campaignId }: {
  view?: View;
  campaignId?: string;
}): JSX.Element {
  const router = useRouter();
  const [data, setData] = useState<CampaignResponse | null>(null);
  const [drafts, setDrafts] = useState<EmailCampaignDraft[]>([]);
  const [templates, setTemplates] = useState<SalesTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<(typeof statusFilters)[number]>('all');
  const [step, setStep] = useState<BuilderStep>('audience');
  const [leadSearch, setLeadSearch] = useState('');
  const [audienceKind, setAudienceKind] = useState<AudienceKind>('all');
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateCategory, setTemplateCategory] = useState('all');
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<SalesTemplate | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [name, setName] = useState('Untitled campaign');
  const [description, setDescription] = useState('');
  const [trigger, setTrigger] = useState<EmailCampaignTrigger>({ type: 'manual', value: '' });
  const [targetingRules, setTargetingRules] = useState<EmailCampaignFilter[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [stopConditions, setStopConditions] = useState<EmailCampaignStopConditions>({
    reply: true, unsubscribe: true, stage_change: true, appointment: true,
  });
  const [actions, setActions] = useState<EmailCampaignAction[]>([]);
  const [activeActionId, setActiveActionId] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [validation, setValidation] = useState<Record<string, string>>({});
  const [preheader, setPreheader] = useState('');
  const [provider, setProvider] = useState<EmailCampaignProvider>('gmail');
  const [classification, setClassification] = useState<EmailCampaignClassification>('marketing');
  const [senders, setSenders] = useState('');
  const [dailyLimit, setDailyLimit] = useState(10);
  const [sendAt, setSendAt] = useState('');
  const [trackingEnabled, setTrackingEnabled] = useState(true);
  const [acknowledged, setAcknowledged] = useState(false);
  const [messages, setMessages] = useState<EmailCampaignMessage[]>([]);
  const [activeMessageId, setActiveMessageId] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [gmailConnected, setGmailConnected] = useState(false);
  const [gmailEmail, setGmailEmail] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError('');
    try {
      const [campaignData, templateData, gmail] = await Promise.all([
        workspaceFetch<CampaignResponse>('/api/email-campaigns'),
        workspaceFetch<{ templates: SalesTemplate[] }>('/api/sales-templates'),
        workspaceFetch<{ connection: { email: string; status: string } | null }>('/api/gmail').catch(() => ({ connection: null })),
      ]);
      setData(campaignData);
      setDrafts(campaignData.campaigns);
      setTemplates(templateData.templates.filter((template) => !template.archived));
      setGmailConnected(gmail.connection?.status === 'connected');
      setGmailEmail(gmail.connection?.email ?? '');
      const copyId = new URLSearchParams(window.location.search).get('copy');
      const source = view === 'builder' && copyId
        ? campaignData.campaigns.find((campaign) => campaign.id === copyId) ?? null
        : null;
      if (view === 'builder' && campaignId) {
        const saved = campaignData.campaigns.find((campaign) => campaign.id === campaignId)
          ?? (await workspaceFetch<{ campaign: EmailCampaignDraft }>(`/api/email-campaigns?id=${encodeURIComponent(campaignId)}`)).campaign;
        setDraftId(saved.id);
        setName(saved.name || 'Untitled campaign');
        setDescription(saved.description ?? '');
        setEnabled(saved.enabled);
        setTrigger(saved.trigger_definition ?? { type: 'manual', value: '' });
        setTargetingRules(saved.targeting_rules ?? []);
        setStopConditions(saved.stop_conditions ?? { reply: true, unsubscribe: true, stage_change: true, appointment: true });
        setActions(saved.actions ?? []);
        setActiveActionId(saved.actions?.[0]?.id ?? '');
        setProvider(saved.provider);
        setClassification(saved.classification);
        setSelectedLeadIds(saved.audience.map(recipientId));
        setSelectedTemplate(saved.template_snapshot);
        setMessages(saved.message_drafts);
        setActiveMessageId(saved.message_drafts[0] ? recipientId(saved.message_drafts[0]) : '');
        setPreheader(saved.preheader);
        setSenders(saved.sender_accounts.join(', '));
        setDailyLimit(saved.daily_limit);
        setSendAt(saved.send_at ? saved.send_at.slice(0, 16) : '');
        setTrackingEnabled(saved.tracking_enabled);
        setAcknowledged(saved.acknowledged);
      } else if (source) {
        setName(`${source.name || 'Untitled campaign'} copy`);
        setDescription(source.description ?? '');
        setTrigger(source.trigger_definition);
        setTargetingRules(source.targeting_rules);
        setStopConditions(source.stop_conditions);
        setActions(source.actions);
        setActiveActionId(source.actions[0]?.id ?? '');
        setEnabled(false);
        setProvider(source.provider);
        setClassification(source.classification);
        setSelectedLeadIds(source.audience.map(recipientId));
        setSelectedTemplate(source.template_snapshot);
        setMessages(source.message_drafts);
        setActiveMessageId(source.message_drafts[0] ? recipientId(source.message_drafts[0]) : '');
        setPreheader(source.preheader);
        setSenders(source.sender_accounts.join(', '));
        setDailyLimit(source.daily_limit);
        setTrackingEnabled(source.tracking_enabled);
        setAcknowledged(false);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Campaigns could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [campaignId, view]);

  useEffect(() => { void load(); }, [load]);

  const audience = useMemo(() => (data?.eligibleLeads ?? []).filter((lead) =>
    (audienceKind === 'all' || (lead.kind ?? 'lead') === audienceKind)
    && `${lead.full_name} ${lead.email} ${lead.company ?? ''}`.toLowerCase().includes(leadSearch.toLowerCase())), [data, leadSearch, audienceKind]);
  const audienceCounts = useMemo(() => {
    const all = data?.eligibleLeads ?? [];
    return { all: all.length, lead: all.filter((item) => (item.kind ?? 'lead') === 'lead').length, client: all.filter((item) => item.kind === 'client').length };
  }, [data]);
  const categories = useMemo(() => ['all', ...Array.from(new Set(templates.map((template) => template.category)))], [templates]);
  const visibleTemplates = useMemo(() => templates.filter((template) =>
    (templateCategory === 'all' || template.category === templateCategory)
    && `${template.name} ${template.category}`.toLowerCase().includes(templateSearch.toLowerCase())), [templates, templateSearch, templateCategory]);
  const senderList = campaignSenderAccounts(senders);
  const selectedAudience = selectedLeadIds.map((id) => data?.eligibleLeads.find((lead) => lead.id === id))
    .filter((lead): lead is CampaignLead => Boolean(lead));
  const activeMessage = messages.find((message) => recipientId(message) === activeMessageId) ?? messages[0] ?? null;
  const selectedDraft = drafts.find((campaign) => campaign.id === campaignId) ?? null;
  const readiness = {
    gmail: gmailConnected || Boolean(data?.providerReadiness.gmail),
    resend: Boolean(data?.providerReadiness.resend),
  };
  const activeAction = actions.find((action) => action.id === activeActionId) ?? actions[0] ?? null;

  const listRows = [
    ...drafts.map((draft) => ({
      id: draft.id, name: draft.name || 'Untitled campaign', kind: 'draft' as const,
      status: draft.status, audience: draft.audience.length, schedule: draft.send_at,
      provider: providerLabels[draft.provider], template: draft.template_snapshot?.name ?? 'No email selected',
      updatedAt: draft.updated_at, lastError: draft.last_error,
    })),
  ].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const visibleRows = listRows.filter((row) => filter === 'all'
    || (filter === 'active' ? ['active', 'starting', 'launched'].includes(row.status) : row.status === filter));
  const scheduledRecipients = listRows.reduce((sum, row) => sum + (['scheduled', 'ready'].includes(row.status) ? row.audience : 0), 0);

  const updateMessage = (changes: Partial<EmailCampaignMessage>): void => {
    if (!activeMessage) return;
    setMessages((current) => current.map((message) => recipientId(message) === recipientId(activeMessage) ? { ...message, ...changes } : message));
  };

  const draftPayload = (status: 'draft' | 'review' = 'draft') => ({
    name: name.trim(),
    description,
    enabled,
    trigger_definition: trigger,
    targeting_rules: targetingRules,
    actions,
    stop_conditions: stopConditions,
    status,
    provider,
    classification,
    sender_accounts: senderList,
    daily_limit: dailyLimit,
    send_at: sendAt ? new Date(sendAt).toISOString() : null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Phoenix',
    tracking_enabled: trackingEnabled,
    audience: selectedAudience.map((lead) => ({
      leadId: lead.kind === 'client' ? null : lead.id, clientId: lead.kind === 'client' ? lead.id : null,
      name: lead.full_name, email: lead.email,
    })),
    template_snapshot: selectedTemplate,
    message_drafts: messages,
    preheader,
    acknowledged,
  });

  const validateStep = (current: BuilderStep): boolean => {
    const issues: Record<string, string> = {};
    if (current === 'audience') {
      if (!name.trim() || name.trim() === 'Untitled campaign') issues.name = 'Campaign name is required.';
      if (!trigger.type) issues.trigger = 'Choose what starts this campaign.';
      if (trigger.type === 'manual' && !selectedLeadIds.length) issues.audience = 'Select at least one contact.';
      if (trigger.type === 'holiday' && !trigger.start_at) issues.trigger = 'Choose the holiday date.';
      if (trigger.type === 'stage_change' && !trigger.value.trim()) issues.trigger = 'Choose the lead stage.';
    }
    if (current === 'content') {
      if (!actions.length) issues.actions = 'Add at least one email or task action.';
      for (const action of actions.filter((item) => item.enabled)) {
        if (action.type === 'email' && (!action.subject.trim() || !action.body.trim())) {
          issues[`action:${action.id}`] = 'Complete the email subject and body.';
        }
        if (action.type === 'task' && !action.task_subject.trim()) issues[`action:${action.id}`] = 'Add a task title.';
      }
    }
    if (current === 'schedule') {
      if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 50) issues.dailyLimit = 'Daily limit must be 1-50.';
    }
    setValidation(issues);
    return Object.keys(issues).length === 0;
  };

  const saveDraft = async (status: 'draft' | 'review' = 'draft', quiet = false): Promise<string | null> => {
    if (busy) return null;
    setBusy(true); setError(''); if (!quiet) setNotice('');
    try {
      const result = await workspaceFetch<{ campaign: EmailCampaignDraft }>('/api/email-campaigns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: draftId, campaign: draftPayload(status) }),
      });
      setDraftId(result.campaign.id);
      setDrafts((current) => [result.campaign, ...current.filter((item) => item.id !== result.campaign.id)]);
      if (!quiet) setNotice(status === 'review' ? 'Campaign saved for review.' : 'Draft saved.');
      return result.campaign.id;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Campaign could not be saved.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const prepareMessages = async (): Promise<void> => {
    if (!actions.some((action) => action.enabled) || (trigger.type === 'manual' && !selectedAudience.length) || preparing) return;
    setPreparing(true); setError('');
    try {
      const prepared: EmailCampaignMessage[] = [];
      for (const lead of selectedAudience) {
        const firstEmail = actions.find((action) => action.enabled && action.type === 'email');
        const previewTemplate = firstEmail?.type === 'email'
          ? selectedTemplate
          : selectedTemplate ?? null;
        const rendered = firstEmail?.type === 'email'
          ? { subject: firstEmail.subject, body: firstEmail.body }
          : previewTemplate?.id.startsWith('campaign_blank_')
          ? { subject: previewTemplate.subject, body: previewTemplate.email_body }
          : previewTemplate ? await workspaceFetch<{ subject: string; body: string }>('/api/sales-templates', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirmed: true, conversation: `${lead.kind === 'client' ? 'client' : 'lead'}:${lead.id}`, channel: 'email',
              id: previewTemplate.id, revision: previewTemplate.revision }),
          }) : { subject: '', body: '' };
        prepared.push({
          leadId: lead.kind === 'client' ? null : lead.id, clientId: lead.kind === 'client' ? lead.id : null,
          subject: rendered.subject, body: rendered.body,
          citedSignals: [`CRM ${lead.kind === 'client' ? 'account' : 'lead'}: ${lead.full_name}`, `Template: ${previewTemplate?.name ?? 'Campaign action'}`] });
      }
      setMessages(prepared);
      setActiveMessageId(prepared[0] ? recipientId(prepared[0]) : '');
      setStep('review');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Email previews could not be prepared.');
    } finally {
      setPreparing(false);
    }
  };

  const launch = async (): Promise<void> => {
    if (!acknowledged || busy) return;
    if (!enabled) { setError('Activate the campaign in Schedule before launch.'); return; }
    const id = await saveDraft('review', true);
    if (!id) return;
    if (!readiness[provider]) {
      setError('');
      setNotice(`Campaign saved. Choose or configure ${providerLabels[provider]} before launch.`);
      setDraftId(id);
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      await workspaceFetch(`/api/email-campaigns/${encodeURIComponent(id)}/launch`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acknowledged: true }),
      });
      setNotice('Campaign accepted for delivery.');
      router.push('/outreach/campaigns');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Campaign could not be launched. The draft remains saved.');
      setDraftId(id);
    } finally {
      setBusy(false);
    }
  };

  if (view === 'builder') {
    const stepIndex = builderSteps.findIndex((item) => item.id === step);
    const goTo = (target: BuilderStep): void => {
      const targetIndex = builderSteps.findIndex((item) => item.id === target);
      if (targetIndex > stepIndex && !validateStep(step)) return;
      setStep(target);
    };
    const continueStep = (): void => {
      if (!validateStep(step)) return;
      if (step === 'schedule') { void prepareMessages(); return; }
      const next = builderSteps[stepIndex + 1];
      if (next) setStep(next.id);
    };
    const visibleIds = audience.map((lead) => lead.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedLeadIds.includes(id));
    const invalid = (key: string): string => validation[key] ? 'border-cui-danger ring-1 ring-cui-danger' : '';
    const updateAction = (id: string, changes: Partial<EmailCampaignAction>): void =>
      setActions(actions.map((item) => item.id === id ? { ...item, ...changes } as EmailCampaignAction : item));
    const removeAction = (id: string): void => {
      setActions(actions.filter((item) => item.id !== id));
      setActiveActionId(actions.find((item) => item.id !== id)?.id ?? '');
    };
    const addEmailAction = (): void => {
      const template = blankTemplate();
      const action: EmailCampaignAction = { id: crypto.randomUUID(), type: 'email', day: 0, enabled: true,
        subject: '', body: '', preheader, template: { id: template.id, revision: template.revision, email_design: template.email_design } };
      setSelectedTemplate(template); setActions([...actions, action]); setActiveActionId(action.id);
      setValidation((current) => ({ ...current, actions: '' }));
    };
    const addTaskAction = (): void => {
      const action: EmailCampaignAction = { id: crypto.randomUUID(), type: 'task', day: actions.length ? 3 : 0,
        enabled: true, task_subject: '', task_description: '' };
      setActions([...actions, action]); setActiveActionId(action.id);
      setValidation((current) => ({ ...current, actions: '' }));
    };
    const activeStops = Object.entries(stopConditions).filter(([, value]) => value)
      .map(([key]) => ({ reply: 'Reply', unsubscribe: 'Unsubscribe', stage_change: 'Stage change', appointment: 'Appointment' })[key] ?? key);
    const summaryRows: Array<[string, string]> = [
      ['Trigger', triggerLabels[trigger.type]],
      ['Recipients', trigger.type === 'manual' ? String(selectedLeadIds.length) : 'Rule-based'],
      ['Provider', providerLabels[provider]],
      ['Classification', classification === 'marketing' ? 'Marketing' : 'Transactional'],
      ['Status', enabled ? 'Active at launch' : 'Paused'],
    ];
    const sectionClass = 'grid gap-4 py-5 first:pt-0 last:pb-0 md:grid-cols-[11rem_minmax(0,1fr)]';
    const sectionTitle = 'text-sm font-semibold text-cui-dark';

    return <SectionLayout title="Campaign builder">
      <div className="mx-auto max-w-7xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cui-border bg-cui-panel px-4 py-3 shadow-card">
          <div className="min-w-0 flex-1">
            <label className="sr-only" htmlFor="campaign-title">Campaign title</label>
            <input id="campaign-title" aria-label="Campaign title" className="w-full border-0 bg-transparent text-lg font-bold text-cui-dark outline-none"
              value={name} maxLength={120} aria-invalid={Boolean(validation.name)}
              onChange={(event) => { setName(event.target.value); setValidation((current) => ({ ...current, name: '' })); }} />
            {validation.name
              ? <p role="alert" className="text-xs text-cui-danger">{validation.name}</p>
              : <p className="text-xs text-cui-muted">{draftId ? 'Draft saved' : 'New draft'}</p>}
          </div>
          <div className="flex items-center gap-2">
            <Link href="/outreach/campaigns" className="crm-button"><ArrowLeft size={15} /> Exit</Link>
            <button type="button" className="crm-button" disabled={busy} onClick={() => void saveDraft()}>{busy ? 'Saving...' : 'Save draft'}</button>
          </div>
        </header>

        {error ? <p role="alert" className="rounded-xl border border-cui-danger/40 bg-cui-danger/10 p-3 text-sm text-cui-danger">{error}</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-cui-success/40 bg-cui-success/10 p-3 text-sm">{notice}</p> : null}

        <ol className="grid grid-cols-2 gap-2 md:grid-cols-4" role="tablist" aria-label="Campaign setup">
          {builderSteps.map(({ id, label }, index) => {
            const state = index < stepIndex ? 'done' : index === stepIndex ? 'current' : 'upcoming';
            return <li key={id} role="presentation">
              <button type="button" role="tab" aria-selected={step === id} onClick={() => goTo(id)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cui-primary ${
                  state === 'current' ? 'border-cui-primary-strong bg-cui-panel shadow-card' : 'border-cui-border bg-cui-panel/70 hover:bg-cui-panel'}`}>
                <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  state === 'done' ? 'bg-cui-success text-white' : state === 'current' ? 'bg-cui-primary-strong text-white' : 'bg-cui-light text-cui-muted'}`}>
                  {state === 'done' ? <Check size={14} /> : index + 1}
                </span>
                <span className={`truncate text-sm font-semibold ${state === 'upcoming' ? 'text-cui-muted' : 'text-cui-dark'}`}>{index + 1}. {label}</span>
              </button>
            </li>;
          })}
        </ol>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="min-w-0 space-y-4">
            {loading ? <Card><CardBody><p role="status" className="text-sm text-cui-muted">Loading campaign workspace...</p></CardBody></Card> : null}

            {!loading && step === 'audience' ? <Card>
              <CardHeader>Trigger & audience</CardHeader>
              <CardBody className="space-y-5">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="text-xs font-semibold">Campaign trigger
                    <select className={`crm-input mt-1 ${invalid('trigger')}`} aria-invalid={Boolean(validation.trigger)} value={trigger.type}
                      onChange={(event) => { setTrigger({ type: event.target.value as EmailCampaignTrigger['type'], value: '' }); setValidation((current) => ({ ...current, trigger: '' })); }}>
                      <option value="manual">Manual audience</option>
                      <option value="new_lead">New lead created</option>
                      <option value="stage_change">Lead stage changes</option>
                      <option value="birthday">Birthday</option>
                      <option value="holiday">Holiday or date</option>
                    </select>
                    {validation.trigger ? <span role="alert" className="mt-1 block text-xs text-cui-danger">{validation.trigger}</span> : null}
                  </label>
                  {trigger.type === 'stage_change' ? <label className="text-xs font-semibold">Stage
                    <select className={`crm-input mt-1 ${invalid('trigger')}`} value={trigger.value}
                      onChange={(event) => { setTrigger({ ...trigger, value: event.target.value }); setValidation((current) => ({ ...current, trigger: '' })); }}>
                      <option value="">Choose stage</option><option value="new">New</option><option value="contacted">Contacted</option>
                      <option value="quoted">Quoted</option><option value="follow_up">Follow-up</option>
                    </select></label>
                  : trigger.type === 'holiday' ? <label className="text-xs font-semibold">Campaign date
                    <input className={`crm-input mt-1 ${invalid('trigger')}`} type="date" value={trigger.start_at?.slice(0, 10) ?? ''}
                      onChange={(event) => { setTrigger({ ...trigger, value: event.target.value, start_at: `${event.target.value}T09:00:00` }); setValidation((current) => ({ ...current, trigger: '' })); }} /></label>
                  : null}
                  <label className={`text-xs font-semibold ${trigger.type === 'stage_change' || trigger.type === 'holiday' ? 'md:col-span-2' : ''}`}>Description
                    <input aria-label="Campaign description" className="crm-input mt-1" maxLength={500} value={description}
                      onChange={(event) => setDescription(event.target.value)} />
                  </label>
                </div>

                <details className="rounded-xl border border-cui-border" open={rulesOpen || targetingRules.length > 0 || trigger.type !== 'manual'}
                  onToggle={(event) => setRulesOpen(event.currentTarget.open)}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                    <span className="text-sm font-semibold">Targeting rules <span className="ml-1 text-xs font-normal text-cui-muted">Optional</span></span>
                    <span className="text-xs text-cui-muted">{targetingRules.length ? `${targetingRules.length} rule${targetingRules.length === 1 ? '' : 's'}` : 'None'}</span>
                  </summary>
                  <div className="space-y-2 border-t border-cui-border p-4">
                    {targetingRules.map((rule, index) => <div key={rule.id} className="grid gap-2 md:grid-cols-[1fr_1fr_2fr_auto]">
                      <select aria-label={`Rule ${index + 1} field`} className="crm-input" value={rule.field}
                        onChange={(event) => setTargetingRules(targetingRules.map((item) => item.id === rule.id ? { ...item, field: event.target.value as EmailCampaignFilter['field'] } : item))}>
                        <option value="status">Lead status</option><option value="line_of_business">Line of business</option>
                        <option value="agent_user_id">Assigned agent</option><option value="business">Company</option>
                      </select>
                      <select aria-label={`Rule ${index + 1} operator`} className="crm-input" value={rule.operator}
                        onChange={(event) => setTargetingRules(targetingRules.map((item) => item.id === rule.id ? { ...item, operator: event.target.value as EmailCampaignFilter['operator'] } : item))}>
                        <option value="equals">is</option><option value="not_equals">is not</option><option value="contains">contains</option>
                      </select>
                      <input aria-label={`Rule ${index + 1} value`} className="crm-input" value={rule.value} placeholder="Value"
                        onChange={(event) => setTargetingRules(targetingRules.map((item) => item.id === rule.id ? { ...item, value: event.target.value } : item))} />
                      <button type="button" className="crm-button" aria-label={`Remove rule ${index + 1}`}
                        onClick={() => setTargetingRules(targetingRules.filter((item) => item.id !== rule.id))}>Remove</button>
                    </div>)}
                    <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-cui-primary-strong hover:underline"
                      onClick={() => setTargetingRules([...targetingRules, { id: crypto.randomUUID(), field: 'status', operator: 'equals', value: '' }])}>
                      <Plus size={14} /> Add rule
                    </button>
                  </div>
                </details>

                {trigger.type === 'manual' ? <section className={`overflow-hidden rounded-xl border ${validation.audience ? 'border-cui-danger' : 'border-cui-border'}`}>
                  <div className="flex flex-wrap items-center gap-3 border-b border-cui-border px-4 py-3">
                    <h3 className="text-sm font-semibold">Recipients</h3>
                    <span className="text-xs text-cui-muted">{selectedLeadIds.length} selected</span>
                    {selectedLeadIds.length ? <button type="button" className="text-xs font-semibold text-cui-primary-strong hover:underline"
                      onClick={() => { setSelectedLeadIds([]); setMessages([]); }}>Clear</button> : null}
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <input aria-label="Find contacts" className="crm-input !w-60" value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)}
                        placeholder="Search name, email or company" />
                      <div role="group" aria-label="Audience type" className="crm-tabs !shadow-none">
                        {([['all', 'All'], ['lead', 'Leads'], ['client', 'Accounts']] as Array<[AudienceKind, string]>).map(([kind, label]) =>
                          <button key={kind} type="button" className="crm-tab" aria-pressed={audienceKind === kind} onClick={() => setAudienceKind(kind)}>
                            {label} ({audienceCounts[kind]})
                          </button>)}
                      </div>
                    </div>
                  </div>
                  {validation.audience ? <p role="alert" className="border-b border-cui-danger/30 bg-cui-danger/10 px-4 py-2 text-xs text-cui-danger">{validation.audience}</p> : null}
                  <div className="max-h-[28rem] overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-cui-light text-left text-[11px] uppercase tracking-wide text-cui-muted">
                        <tr>
                          <th className="w-10 px-4 py-2"><input type="checkbox" aria-label="Select all shown" checked={allVisibleSelected} disabled={!visibleIds.length}
                            onChange={() => {
                              setMessages([]);
                              setSelectedLeadIds((current) => allVisibleSelected
                                ? current.filter((id) => !visibleIds.includes(id))
                                : [...new Set([...current, ...visibleIds])].slice(0, 1000));
                            }} /></th>
                          <th className="px-2 py-2 font-semibold">Name</th>
                          <th className="px-2 py-2 font-semibold">Type</th>
                          <th className="px-2 py-2 font-semibold">Email</th>
                          <th className="px-2 py-2 font-semibold">Company</th>
                        </tr>
                      </thead>
                      <tbody>
                        {audience.map((lead) => <tr key={lead.id} className="border-t border-cui-border hover:bg-cui-light/60">
                          <td className="px-4 py-2"><input type="checkbox" aria-label={lead.full_name} checked={selectedLeadIds.includes(lead.id)} onChange={() => {
                            setMessages([]);
                            setSelectedLeadIds((current) => current.includes(lead.id)
                              ? current.filter((id) => id !== lead.id) : current.length < 1000 ? [...current, lead.id] : current);
                          }} /></td>
                          <td className="px-2 py-2 font-semibold text-cui-dark">{lead.full_name}</td>
                          <td className="px-2 py-2"><span className="rounded bg-cui-light px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cui-muted">{lead.kind === 'client' ? 'Account' : 'Lead'}</span></td>
                          <td className="max-w-[16rem] truncate px-2 py-2 text-cui-muted">{lead.email}</td>
                          <td className="max-w-[14rem] truncate px-2 py-2 text-cui-muted">{lead.company ?? '—'}</td>
                        </tr>)}
                        {!audience.length ? <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-cui-muted">No contacts match.</td></tr> : null}
                      </tbody>
                    </table>
                  </div>
                </section> : null}
              </CardBody>
            </Card> : null}

            {!loading && step === 'content' ? <Card>
              <CardHeader actions={actions.length ? <div className="flex gap-2">
                <button type="button" className="crm-button" onClick={addTaskAction}>Add task</button>
                <button type="button" className="crm-button-primary" onClick={addEmailAction}><Plus size={15} /> Add email</button>
              </div> : undefined}>Sequence</CardHeader>
              <CardBody className="space-y-4">
                {validation.actions ? <p role="alert" className="rounded-xl border border-cui-danger/40 bg-cui-danger/10 px-3 py-2 text-xs text-cui-danger">{validation.actions}</p> : null}
                {actions.length ? <div className="flex flex-wrap gap-2">
                  {actions.map((action) => <button type="button" key={action.id} className="crm-tab rounded-full border border-cui-border"
                    aria-pressed={activeAction?.id === action.id} onClick={() => setActiveActionId(action.id)}>
                    {`Day ${action.day} · ${action.type === 'email' ? 'Email' : 'Task'}`}
                  </button>)}
                </div> : null}
                {activeAction?.type === 'email' ? <div className={`overflow-hidden rounded-xl border ${validation[`action:${activeAction.id}`] ? 'border-cui-danger' : 'border-cui-border'}`}>
                  <div className="flex flex-wrap items-center gap-3 border-b border-cui-border bg-cui-light/60 px-4 py-2">
                    <span className="text-sm font-semibold">Send email</span>
                    <label className="flex items-center gap-2 text-xs font-semibold">Day
                      <input aria-label="Email action day" className="crm-input !w-20" type="number" min={0} max={365} value={activeAction.day}
                        onChange={(event) => updateAction(activeAction.id, { day: event.target.valueAsNumber })} />
                    </label>
                    <div className="ml-auto flex items-center gap-2">
                      <details className="relative">
                        <summary className="crm-button cursor-pointer list-none">Choose template</summary>
                        <div className="absolute right-0 top-full z-30 mt-2 w-[min(28rem,90vw)] rounded-xl border border-cui-border bg-cui-panel p-3 shadow-panel">
                          <input aria-label="Search email templates" className="crm-input w-full" value={templateSearch}
                            onChange={(event) => setTemplateSearch(event.target.value)} placeholder="Search templates" />
                          <div className="mt-2 flex flex-wrap gap-1">{categories.map((category) => <button type="button" key={category} className="crm-tab !min-h-7 text-xs"
                            aria-pressed={templateCategory === category} onClick={() => setTemplateCategory(category)}>{category === 'all' ? 'All' : category}</button>)}</div>
                          <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                            <button type="button" className="w-full rounded-lg border border-dashed border-cui-border p-2 text-left text-sm font-semibold hover:bg-cui-light" onClick={(event) => {
                              const template = blankTemplate(); setSelectedTemplate(template);
                              updateAction(activeAction.id, { subject: '', body: '', preheader, template: { id: template.id, revision: 0, email_design: template.email_design } });
                              event.currentTarget.closest('details')?.removeAttribute('open');
                            }}>Create from scratch</button>
                            {visibleTemplates.map((template) => <button type="button" key={template.id}
                              className="w-full rounded-lg border border-cui-border p-2 text-left hover:bg-cui-light" onClick={(event) => {
                                setSelectedTemplate(template);
                                updateAction(activeAction.id, { subject: template.subject, body: template.email_body, preheader,
                                  template: { id: template.id, revision: template.revision, email_design: template.email_design } });
                                event.currentTarget.closest('details')?.removeAttribute('open');
                              }}><span className="block text-sm font-semibold">{template.name}</span><span className="block truncate text-xs text-cui-muted">{template.subject}</span></button>)}
                          </div>
                          <Link href="/templates" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-cui-primary-strong hover:underline"><LayoutTemplate size={13} /> Email Library</Link>
                        </div>
                      </details>
                      <button type="button" className="crm-button" aria-label="Remove email action" onClick={() => removeAction(activeAction.id)}>Remove</button>
                    </div>
                  </div>
                  <div className="space-y-3 p-4">
                    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
                      <label className="text-xs font-semibold">Subject
                        <input aria-label="Email action subject" className={`crm-input mt-1 ${invalid(`action:${activeAction.id}`)}`} maxLength={1000} value={activeAction.subject}
                          onChange={(event) => updateAction(activeAction.id, { subject: event.target.value })} />
                      </label>
                      <label className="text-xs font-semibold">Preheader
                        <input aria-label="Email action preheader" className="crm-input mt-1" maxLength={250} value={activeAction.preheader}
                          onChange={(event) => updateAction(activeAction.id, { preheader: event.target.value })} />
                      </label>
                    </div>
                    <div className={`min-h-[42rem] overflow-hidden rounded-xl border ${validation[`action:${activeAction.id}`] && !activeAction.body.trim() ? 'border-cui-danger ring-1 ring-cui-danger' : 'border-cui-border'}`}>
                      <TemplateCanvasEditor template={{ ...(selectedTemplate ?? blankTemplate()), subject: activeAction.subject, email_body: activeAction.body,
                        email_design: activeAction.template.email_design }} onChange={(next) => {
                        setSelectedTemplate(next);
                        setActions(actions.map((item) => item.id === activeAction.id ? {
                          ...item, subject: next.subject, body: next.email_body,
                          template: { ...('template' in item ? item.template : {}), id: next.id, revision: next.revision, email_design: next.email_design },
                        } : item));
                      }} disabled={busy} onUpload={(uploading) => setBusy(uploading)}
                        channelControl={<span className="text-xs font-semibold text-cui-muted">Email</span>}
                        tags={<span />}
                        bodyRef={() => {}}
                        onBodySelection={() => {}}
                        settings={<span />} />
                    </div>
                    {validation[`action:${activeAction.id}`] ? <p role="alert" className="text-xs text-cui-danger">{validation[`action:${activeAction.id}`]}</p> : null}
                  </div>
                </div> : activeAction?.type === 'task' ? <div className={`overflow-hidden rounded-xl border ${validation[`action:${activeAction.id}`] ? 'border-cui-danger' : 'border-cui-border'}`}>
                  <div className="flex flex-wrap items-center gap-3 border-b border-cui-border bg-cui-light/60 px-4 py-2">
                    <span className="text-sm font-semibold">Create task</span>
                    <label className="flex items-center gap-2 text-xs font-semibold">Day
                      <input aria-label="Task action day" className="crm-input !w-20" type="number" min={0} max={365} value={activeAction.day}
                        onChange={(event) => updateAction(activeAction.id, { day: event.target.valueAsNumber })} />
                    </label>
                    <button type="button" className="crm-button ml-auto" aria-label="Remove task action" onClick={() => removeAction(activeAction.id)}>Remove</button>
                  </div>
                  <div className="space-y-3 p-4">
                    <label className="block text-xs font-semibold">Task title
                      <input aria-label="Task action title" className={`crm-input mt-1 ${invalid(`action:${activeAction.id}`)}`} maxLength={240} value={activeAction.task_subject}
                        onChange={(event) => updateAction(activeAction.id, { task_subject: event.target.value })} />
                    </label>
                    <label className="block text-xs font-semibold">Task details
                      <textarea aria-label="Task action details" className="crm-input mt-1" rows={4} maxLength={2000} value={activeAction.task_description}
                        onChange={(event) => updateAction(activeAction.id, { task_description: event.target.value })} />
                    </label>
                    {validation[`action:${activeAction.id}`] ? <p role="alert" className="text-xs text-cui-danger">{validation[`action:${activeAction.id}`]}</p> : null}
                  </div>
                </div> : <div className="rounded-xl border border-dashed border-cui-border p-10 text-center">
                  <p className="text-sm font-semibold text-cui-dark">No actions yet</p>
                  <div className="mt-3 flex justify-center gap-2">
                    <button type="button" className="crm-button-primary" onClick={addEmailAction}><Plus size={15} /> Add email</button>
                    <button type="button" className="crm-button" onClick={addTaskAction}>Add task</button>
                  </div>
                </div>}
              </CardBody>
            </Card> : null}

            {!loading && step === 'schedule' ? <Card>
              <CardHeader>Schedule & sending rules</CardHeader>
              <CardBody className="divide-y divide-cui-border">
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Sending</h3>
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(['gmail', 'resend'] as const).map((choice) => <button type="button" key={choice} aria-pressed={provider === choice}
                        className={`rounded-xl border p-3 text-left transition ${provider === choice ? 'border-cui-primary-strong bg-cui-primary/5 ring-1 ring-cui-primary-strong' : 'border-cui-border hover:bg-cui-light'}`}
                        onClick={() => { setProvider(choice); setAcknowledged(false); }}>
                        <span className="flex items-center justify-between gap-2"><span className="font-semibold">{providerLabels[choice]}</span>
                          <span className={`h-2 w-2 rounded-full ${readiness[choice] ? 'bg-cui-success' : 'bg-cui-warning'}`} aria-hidden="true" /></span>
                        <span className="mt-1 block truncate text-xs text-cui-muted">{choice === 'gmail' ? gmailEmail || 'Not connected' : readiness.resend ? 'Configured' : 'Not configured'}</span>
                      </button>)}
                    </div>
                    <label className="block text-xs font-semibold">Sender identity
                      <input aria-label="Sender identity" className="crm-input mt-1" value={provider === 'gmail' ? gmailEmail || senders : senders}
                        readOnly={provider === 'gmail' && Boolean(gmailEmail)} onChange={(event) => setSenders(event.target.value)} />
                    </label>
                    {!readiness[provider] ? <p className="flex items-center gap-2 rounded-xl border border-cui-warning/50 bg-cui-warning/10 px-3 py-2 text-xs">
                      <CircleAlert size={14} className="shrink-0" /><span>{providerLabels[provider]} needs connection or deployment setup before sending. Your campaign can still be saved.</span>
                      <InfoHint label={`${providerLabels[provider]} setup`}>Configure {providerLabels[provider]} from My Account or workspace settings. Drafts and previews remain available.</InfoHint>
                    </p> : null}
                  </div>
                </section>
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Classification</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {([['marketing', 'Marketing', 'Consent, suppression and unsubscribe apply.'],
                      ['transactional', 'Transactional', 'Requested service tied to an active relationship.']] as const).map(([value, label, hint]) =>
                      <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${classification === value ? 'border-cui-primary-strong bg-cui-primary/5' : 'border-cui-border'}`}>
                        <input type="radio" name="campaign-classification" className="mt-0.5" checked={classification === value}
                          onChange={() => { setClassification(value); setAcknowledged(false); }} />
                        <span><span className="block text-sm font-semibold">{label}</span><span className="text-xs text-cui-muted">{hint}</span></span>
                      </label>)}
                  </div>
                </section>
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Timing</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-semibold">Send date & time
                      <input aria-label="Campaign send time" type="datetime-local" className="crm-input mt-1" value={sendAt} onChange={(event) => setSendAt(event.target.value)} />
                    </label>
                    <label className="text-xs font-semibold">Daily limit
                      <input aria-label="Daily contact limit" type="number" min={1} max={50} className={`crm-input mt-1 ${invalid('dailyLimit')}`}
                        aria-invalid={Boolean(validation.dailyLimit)} value={dailyLimit} onChange={(event) => setDailyLimit(event.target.valueAsNumber)} />
                      {validation.dailyLimit ? <span role="alert" className="mt-1 block text-xs text-cui-danger">{validation.dailyLimit}</span> : null}
                    </label>
                    <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={trackingEnabled}
                      onChange={(event) => setTrackingEnabled(event.target.checked)} /> Track opens and clicks when supported</label>
                  </div>
                </section>
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Stop when</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {([
                      ['reply', 'The contact replies'],
                      ['unsubscribe', 'The contact unsubscribes'],
                      ['stage_change', 'The lead stage changes'],
                      ['appointment', 'An appointment is booked'],
                    ] as const).map(([key, label]) => <label key={key} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={stopConditions[key]} onChange={(event) => setStopConditions({ ...stopConditions, [key]: event.target.checked })} />{label}
                    </label>)}
                  </div>
                </section>
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Activation</h3>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
                    {trigger.type === 'manual' ? 'Activate campaign at launch' : 'Activate automatically for matching future trigger events'}
                  </label>
                </section>
              </CardBody>
            </Card> : null}

            {!loading && step === 'review' ? <Card>
              <CardHeader>Review & launch</CardHeader>
              <CardBody className="divide-y divide-cui-border">
                <div className="grid gap-3 pb-5 sm:grid-cols-2 lg:grid-cols-4">
                  {([
                    ['Recipients', trigger.type === 'manual' ? String(selectedAudience.length) : 'Rule-based'],
                    ['Actions', String(actions.filter((action) => action.enabled).length)],
                    ['Provider', providerLabels[provider]],
                    ['Classification', classification === 'marketing' ? 'Marketing' : 'Transactional'],
                  ] as const).map(([label, value]) => <div key={label} className="rounded-xl border border-cui-border p-3">
                    <p className="text-[11px] uppercase tracking-wide text-cui-muted">{label}</p><p className="mt-1 text-lg font-bold text-cui-dark">{value}</p>
                  </div>)}
                </div>
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Readiness</h3>
                  <ul className="space-y-2 text-sm">
                    {([
                      [trigger.type !== 'manual' || selectedAudience.length > 0, 'Audience selected', 'danger'],
                      [actions.some((action) => action.enabled), 'At least one action complete', 'danger'],
                      [trigger.type !== 'manual' || (messages.length === selectedAudience.length && messages.length > 0), 'Recipient previews prepared', 'danger'],
                      [readiness[provider], `${providerLabels[provider]} ready`, 'warning'],
                      [enabled, 'Campaign activated', 'danger'],
                    ] as const).map(([ok, label, tone]) => <li key={label} className="flex items-center gap-2">
                      {ok ? <Check size={16} className="text-cui-success" /> : <CircleAlert size={16} className={tone === 'warning' ? 'text-cui-warning' : 'text-cui-danger'} />} {label}
                    </li>)}
                  </ul>
                </section>
                {activeMessage ? <section className={sectionClass}>
                  <h3 className={sectionTitle}>Previews</h3>
                  <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
                    <div className="max-h-[32rem] self-start overflow-y-auto rounded-xl border border-cui-border">
                      {messages.map((message) => {
                        const lead = selectedAudience.find((item) => item.id === recipientId(message));
                        const active = recipientId(message) === recipientId(activeMessage);
                        return <button type="button" key={recipientId(message)} aria-pressed={active}
                          className={`block w-full border-b border-cui-border px-3 py-2 text-left last:border-b-0 ${active ? 'bg-cui-primary/10' : 'hover:bg-cui-light'}`}
                          onClick={() => setActiveMessageId(recipientId(message))}>
                          <span className="block truncate text-sm font-semibold">{lead?.full_name}</span>
                          <span className="block truncate text-xs text-cui-muted">{lead?.email}</span>
                        </button>;
                      })}
                    </div>
                    <div className="min-w-0 space-y-3">
                      <label className="block text-xs font-semibold">Subject<input className="crm-input mt-1" value={activeMessage.subject}
                        maxLength={180} onChange={(event) => updateMessage({ subject: event.target.value })} /></label>
                      <label className="block text-xs font-semibold">Message<textarea className="crm-input mt-1" rows={7} value={activeMessage.body}
                        maxLength={10000} onChange={(event) => updateMessage({ body: event.target.value })} /></label>
                      <EmailDesignPreview body={activeMessage.body} design={selectedTemplate?.email_design} formatting={{ preheader }} />
                    </div>
                  </div>
                </section> : null}
                <section className={sectionClass}>
                  <h3 className={sectionTitle}>Confirmation</h3>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
                    <span>I reviewed the audience, {classification} classification, provider and each preview.
                      <InfoHint label="Classification requirements">{classification === 'marketing'
                        ? 'Marketing email requires permission, suppression handling and unsubscribe links.'
                        : 'Transactional messages must relate to a requested service or existing relationship.'}</InfoHint></span>
                  </label>
                </section>
              </CardBody>
            </Card> : null}

            <footer className="sticky bottom-3 flex items-center justify-between gap-2 rounded-xl border border-cui-border bg-cui-panel px-4 py-3 shadow-card">
              <button type="button" className="crm-button" disabled={stepIndex === 0} onClick={() => {
                const previous = builderSteps[stepIndex - 1]; if (previous) setStep(previous.id);
              }}><ArrowLeft size={15} /> Back</button>
              {step !== 'review'
                ? <button type="button" className="crm-button-primary" disabled={preparing} onClick={continueStep}>
                  {preparing ? 'Preparing...' : step === 'schedule' ? 'Prepare previews' : 'Continue'} <ArrowRight size={15} /></button>
                : <button type="button" className="crm-button-primary" disabled={busy || !acknowledged || !actions.some((action) => action.enabled)}
                  onClick={() => void launch()}><Send size={15} />{busy ? 'Launching...' : 'Launch campaign'}</button>}
            </footer>
          </div>

          <aside className="hidden lg:block">
            <div className="sticky top-4">
              <Card>
                <CardHeader>Summary</CardHeader>
                <CardBody className="space-y-4 text-sm">
                  <dl className="space-y-2">
                    {summaryRows.map(([label, value]) => <div key={label} className="flex items-center justify-between gap-3">
                      <dt className="text-xs text-cui-muted">{label}</dt><dd className="truncate text-xs font-semibold text-cui-dark">{value}</dd>
                    </div>)}
                  </dl>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-cui-muted">Sequence</p>
                    <ol className="mt-2 space-y-1.5">
                      {actions.length ? actions.map((action) => <li key={action.id}>
                        <button type="button" className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left ${
                          step === 'content' && activeAction?.id === action.id ? 'border-cui-primary-strong bg-cui-primary/5' : 'border-cui-border hover:bg-cui-light'}`}
                          onClick={() => { setActiveActionId(action.id); goTo('content'); }}>
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-semibold text-cui-dark">{action.type === 'email' ? action.subject || 'Untitled email' : action.task_subject || 'Untitled task'}</span>
                            <span className="block text-[11px] text-cui-muted">{action.type === 'email' ? 'Send email' : 'Create task'}</span>
                          </span>
                          <span className="shrink-0 rounded bg-cui-light px-1.5 py-0.5 text-[11px] font-semibold text-cui-primary-strong">Day {action.day}</span>
                        </button>
                      </li>) : <li className="rounded-lg border border-dashed border-cui-border px-2.5 py-2 text-xs text-cui-muted">No actions yet</li>}
                    </ol>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-cui-muted">Stops when</p>
                    <p className="mt-1 text-xs">{activeStops.length ? activeStops.join(' · ') : 'Never'}</p>
                  </div>
                </CardBody>
              </Card>
            </div>
          </aside>
        </div>
      </div>
    </SectionLayout>;
  }

  if (view === 'detail') {
    return <SectionLayout title={selectedDraft?.name || 'Campaign'}>
      <div className="mx-auto max-w-6xl space-y-4">
        <Link href="/outreach/campaigns" className="crm-button"><ArrowLeft size={15} /> Campaigns</Link>
        {loading ? <p role="status">Loading campaign...</p> : selectedDraft ? <Card>
          <CardHeader actions={['draft', 'review'].includes(selectedDraft.status)
            ? <Link href={`/outreach/campaigns/${selectedDraft.id}/edit` as Route} className="crm-button">Edit draft</Link> : undefined}>{selectedDraft.name || 'Untitled campaign'}</CardHeader>
          <CardBody className="space-y-3"><p className="text-sm text-cui-muted">{selectedDraft.audience.length} recipients · {providerLabels[selectedDraft.provider]} · {statusLabel(selectedDraft.status)}</p>
            {selectedDraft.template_snapshot ? <details className="rounded border border-cui-border p-3"><summary className="cursor-pointer text-sm font-semibold">Frozen email copy</summary>
              <div className="mt-3"><EmailDesignPreview body={selectedDraft.message_drafts[0]?.body ?? selectedDraft.template_snapshot.email_body}
                design={selectedDraft.template_snapshot.email_design} formatting={{ preheader: selectedDraft.preheader }} /></div></details> : null}
          </CardBody>
        </Card> : <p className="text-sm text-cui-muted">Campaign not found.</p>}
      </div>
    </SectionLayout>;
  }

  return <SectionLayout title="Campaigns">
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-cui-dark">Campaigns</h1>
          <p className="text-sm text-cui-muted">Build, schedule and review email campaigns.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/templates" className="crm-button"><FileText size={15} /> Email Library</Link>
          <Link href={'/outreach/campaigns/new' as Route} className="crm-button-primary"><Plus size={16} /> New campaign</Link>
        </div>
      </div>
      {error ? <p role="alert" className="rounded border border-cui-danger/40 bg-cui-danger/10 p-3 text-sm text-cui-danger">{error}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="crm-stat crm-stat-primary"><p className="crm-stat-label">Recipients</p><p className="crm-stat-value">{listRows.reduce((sum, row) => sum + row.audience, 0)}</p></div>
        <div className="crm-stat crm-stat-success"><p className="crm-stat-label">Scheduled</p><p className="crm-stat-value">{scheduledRecipients}</p></div>
        <div className="crm-stat crm-stat-secondary"><p className="crm-stat-label">Reply / click</p><p className="crm-stat-value">--</p></div>
        <div className="crm-stat crm-stat-warning"><p className="crm-stat-label">Bounce / opt-out</p><p className="crm-stat-value">--</p></div>
      </div>
      <div className="crm-tabs overflow-x-auto" role="tablist" aria-label="Campaign status">
        {statusFilters.map((value) => <button type="button" key={value} className="crm-tab capitalize" role="tab" aria-selected={filter === value}
          onClick={() => setFilter(value)}>{value}</button>)}
      </div>
      <Card>
        <CardBody className="p-0">
          {loading ? <p role="status" className="p-5 text-sm text-cui-muted">Loading campaigns...</p> : null}
          {!loading && !visibleRows.length ? <div className="p-8 text-center"><Mail className="mx-auto mb-2 text-cui-muted" />
            <p className="text-sm font-semibold">No campaigns match this view.</p>
            <Link href={'/outreach/campaigns/new' as Route} className="mt-3 inline-flex crm-button-primary"><Plus size={15} /> New campaign</Link></div> : null}
          {visibleRows.map((row) => <div key={`${row.kind}:${row.id}`} className="grid gap-3 border-b border-cui-border p-4 last:border-b-0 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(7rem,.7fr)_auto] md:items-center">
            <div className="min-w-0">
              <p className="truncate font-semibold text-cui-text">{row.name}</p>
              <p className="truncate text-xs text-cui-muted">{row.template} · {row.provider}</p>
            </div>
            <div className="text-sm"><p>{row.audience} recipients</p><p className="text-xs text-cui-muted">{row.schedule ? new Date(row.schedule).toLocaleString() : 'No schedule'}</p></div>
            <span className="w-fit rounded bg-cui-light px-2 py-1 text-xs font-semibold text-cui-muted">{statusLabel(row.status)}</span>
            <div className="flex items-center gap-2">
              {row.kind === 'draft' && ['draft', 'review'].includes(row.status) ? <Link href={`/outreach/campaigns/${row.id}/edit` as Route} className="crm-button">Edit</Link>
                : <Link href={`/outreach/campaigns/${row.id}` as Route} className="crm-button">View report</Link>}
              {row.kind === 'draft' ? <button type="button" className="crm-button" aria-label={`Duplicate ${row.name}`} title="Duplicate"
                onClick={() => router.push(`/outreach/campaigns/new?copy=${encodeURIComponent(row.id)}` as Route)}><Copy size={15} /></button> : null}
            </div>
            {row.lastError ? <p className="text-xs text-cui-danger md:col-span-4">Last provider action needs review.</p> : null}
          </div>)}
        </CardBody>
      </Card>
    </div>
  </SectionLayout>;
}
