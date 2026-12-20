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

  if (view === 'builder') return <SectionLayout title="Campaign builder">
    <div className="mx-auto max-w-7xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded border border-cui-border bg-cui-panel p-4 shadow-card">
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor="campaign-title">Campaign title</label>
          <input id="campaign-title" aria-label="Campaign title" className="w-full border-0 bg-transparent text-lg font-bold text-cui-dark outline-none"
            value={name} maxLength={120} aria-invalid={Boolean(validation.name)}
            onChange={(event) => { setName(event.target.value); setValidation((current) => ({ ...current, name: '' })); }} />
          {validation.name ? <p role="alert" className="mt-1 text-xs text-cui-danger">{validation.name}</p> : null}
          <p className="mt-1 text-xs text-cui-muted">{draftId ? 'Draft saved' : 'New draft'} · {selectedLeadIds.length} contacts</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/outreach/campaigns" className="crm-button"><ArrowLeft size={15} /> Exit</Link>
          <button type="button" className="crm-button" disabled={busy} onClick={() => void saveDraft()}>{busy ? 'Saving...' : 'Save draft'}</button>
        </div>
      </header>

      {error ? <p role="alert" className="rounded border border-cui-danger/40 bg-cui-danger/10 p-3 text-sm text-cui-danger">{error}</p> : null}
      {notice ? <p role="status" className="rounded border border-cui-success/40 bg-cui-success/10 p-3 text-sm">{notice}</p> : null}

      <div className="crm-tabs overflow-x-auto" role="tablist" aria-label="Campaign setup">
        {builderSteps.map(({ id, label, icon: Icon }, index) => <button key={id} type="button" className="crm-tab whitespace-nowrap"
          role="tab" aria-selected={step === id} onClick={() => {
            if (index > builderSteps.findIndex((item) => item.id === step) && !validateStep(step)) return;
            setStep(id);
          }}>
          <Icon size={15} /> {index + 1}. {label}
        </button>)}
      </div>

      {loading ? <Card><CardBody><p role="status" className="text-sm text-cui-muted">Loading campaign workspace...</p></CardBody></Card> : null}

      {!loading && step === 'audience' ? <Card>
        <CardHeader>Trigger & audience</CardHeader>
        <CardBody className="space-y-4">
          <label className="block text-xs font-semibold">Description
            <input aria-label="Campaign description" className="crm-input mt-1 w-full" maxLength={500} value={description}
              onChange={(event) => setDescription(event.target.value)} placeholder="Why this campaign exists" />
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs font-semibold">Campaign trigger
              <select className={`crm-input mt-1 ${validation.trigger ? 'border-cui-danger ring-1 ring-cui-danger' : ''}`}
                aria-invalid={Boolean(validation.trigger)} value={trigger.type}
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
              <select className="crm-input mt-1" value={trigger.value} onChange={(event) => setTrigger({ ...trigger, value: event.target.value })}>
                <option value="">Choose stage</option><option value="new">New</option><option value="contacted">Contacted</option>
                <option value="quoted">Quoted</option><option value="follow_up">Follow-up</option>
              </select></label> : trigger.type === 'holiday' ? <label className="text-xs font-semibold">Campaign date
              <input className="crm-input mt-1" type="date" value={trigger.start_at?.slice(0, 10) ?? ''}
                onChange={(event) => setTrigger({ ...trigger, value: event.target.value, start_at: `${event.target.value}T09:00:00` })} /></label>
              : null}
          </div>
          <section className="rounded border border-cui-border p-3">
            <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Targeting rules <span className="text-xs font-normal text-cui-muted">Optional</span></h3>
              <button type="button" className="crm-button" onClick={() => setTargetingRules([...targetingRules, {
                id: crypto.randomUUID(), field: 'status', operator: 'equals', value: '',
              }])}><Plus size={14} /> Add rule</button></div>
            <div className="space-y-2">{targetingRules.map((rule, index) => <div key={rule.id} className="grid gap-2 rounded bg-cui-light p-2 md:grid-cols-[1fr_1fr_2fr_auto]">
              <select aria-label={`Rule ${index + 1} field`} className="crm-input" value={rule.field}
                onChange={(event) => setTargetingRules(targetingRules.map((item) => item.id === rule.id ? { ...item, field: event.target.value as EmailCampaignFilter['field'] } : item))}>
                <option value="status">Lead status</option><option value="line_of_business">Line of business</option>
                <option value="agent_user_id">Assigned agent</option><option value="business">Company</option>
              </select>
              <select aria-label={`Rule ${index + 1} operator`} className="crm-input" value={rule.operator}
                onChange={(event) => setTargetingRules(targetingRules.map((item) => item.id === rule.id ? { ...item, operator: event.target.value as EmailCampaignFilter['operator'] } : item))}>
                <option value="equals">is</option><option value="not_equals">is not</option><option value="contains">contains</option>
              </select>
              <input aria-label={`Rule ${index + 1} value`} className="crm-input" value={rule.value}
                onChange={(event) => setTargetingRules(targetingRules.map((item) => item.id === rule.id ? { ...item, value: event.target.value } : item))}
                placeholder="Value" />
              <button type="button" className="crm-button" aria-label={`Remove rule ${index + 1}`}
                onClick={() => setTargetingRules(targetingRules.filter((item) => item.id !== rule.id))}>Remove</button>
            </div>)}</div>
          </section>
          {trigger.type === 'manual' ? <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-xs font-semibold">Find contacts
              <input className="crm-input mt-1 w-full" value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)}
                placeholder="Search name, email or company" />
            </label>
            <div role="group" aria-label="Audience type" className="crm-tabs">
              {([['all', 'All'], ['lead', 'Leads'], ['client', 'Accounts']] as Array<[AudienceKind, string]>).map(([kind, label]) =>
                <button key={kind} type="button" className="crm-tab" aria-pressed={audienceKind === kind} onClick={() => setAudienceKind(kind)}>
                  {label} ({audienceCounts[kind]})
                </button>)}
            </div>
            <button type="button" className="crm-button" disabled={!audience.length} onClick={() => {
              setSelectedLeadIds((current) => [...new Set([...current, ...audience.map((lead) => lead.id)])].slice(0, 1000)); setMessages([]);
            }}>Select {Math.min(audience.length, 1000)}</button>
            {selectedLeadIds.length ? <button type="button" className="crm-button" onClick={() => { setSelectedLeadIds([]); setMessages([]); }}>Clear</button> : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className={`rounded p-3 ${validation.audience ? 'bg-cui-danger/10 ring-1 ring-cui-danger' : 'bg-cui-light'}`}><p className="text-xs text-cui-muted">Estimated recipients</p><p className="text-xl font-bold">{selectedLeadIds.length}</p></div>
            <div className="rounded bg-cui-light p-3"><p className="text-xs text-cui-muted">Suppression</p><p className="text-sm font-semibold">Unsubscribed and blocked excluded</p></div>
            <div className="rounded bg-cui-light p-3"><p className="text-xs text-cui-muted">Audience mode</p><p className="text-sm font-semibold">Manual + rules</p></div>
          </div>
          <div className="grid max-h-[30rem] gap-2 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
            {audience.map((lead) => <label key={lead.id} className="flex cursor-pointer items-start gap-3 rounded border border-cui-border p-3 hover:bg-cui-light">
              <input type="checkbox" checked={selectedLeadIds.includes(lead.id)} onChange={() => {
                setMessages([]);
                setSelectedLeadIds((current) => current.includes(lead.id)
                  ? current.filter((id) => id !== lead.id) : current.length < 1000 ? [...current, lead.id] : current);
              }} />
              <span className="min-w-0"><span className="block truncate text-sm font-semibold">{lead.full_name}
                <span className="ml-2 rounded bg-cui-light px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cui-muted">{lead.kind === 'client' ? 'Account' : 'Lead'}</span></span>
                <span className="block truncate text-xs text-cui-muted">{lead.company || lead.email}</span></span>
            </label>)}
          </div>
          {validation.audience ? <p role="alert" className="text-xs text-cui-danger">{validation.audience}</p> : null}
          </> : <p className="text-sm text-cui-muted">Recipients enroll when this trigger occurs and match the rules above.</p>}
        </CardBody>
      </Card> : null}

      {!loading && step === 'content' ? <Card>
        <CardHeader actions={<Link href="/templates" className="crm-button"><LayoutTemplate size={15} /> Email Library</Link>}>Campaign actions</CardHeader>
        <CardBody className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)]">
            <aside className="space-y-3">
              <div className="rounded border border-cui-border bg-cui-light p-3">
                <p className="text-xs font-semibold uppercase text-cui-muted">Sequence preview</p>
                <ol className="mt-3 space-y-2 text-sm">
                  <li className="rounded bg-white p-2"><span className="font-semibold">{triggerLabels[trigger.type]}</span><span className="block text-xs text-cui-muted">{selectedLeadIds.length || 'Rule-based'} recipients</span></li>
                  {actions.map((action) => <li key={action.id} className={`rounded p-2 ${activeAction?.id === action.id ? 'border border-cui-primary bg-white' : 'bg-white'}`}>
                    <button type="button" className="w-full text-left" onClick={() => setActiveActionId(action.id)}>
                      <span className="font-semibold">{action.type === 'email' ? 'Send email' : 'Create task'}</span>
                      <span className="ml-2 text-xs text-cui-primary-strong">Day {action.day}</span>
                      <span className="block truncate text-xs text-cui-muted">{action.type === 'email' ? action.subject || 'Untitled email' : action.task_subject}</span>
                    </button>
                  </li>)}
                  <li className="rounded bg-white p-2"><span className="font-semibold">Stop rules</span><span className="block text-xs text-cui-muted">{Object.entries(stopConditions).filter(([, value]) => value).map(([key]) => key.replace('_', ' ')).join(' · ')}</span></li>
                </ol>
              </div>
              <button type="button" className="crm-button-primary w-full" onClick={() => {
                const template = blankTemplate();
                const action: EmailCampaignAction = { id: crypto.randomUUID(), type: 'email', day: 0, enabled: true,
                  subject: '', body: '', preheader, template: { id: template.id, revision: template.revision, email_design: template.email_design } };
                setSelectedTemplate(template); setActions([...actions, action]); setActiveActionId(action.id);
              }}><Plus size={15} /> Add email</button>
              <button type="button" className="crm-button w-full" onClick={() => {
                const action: EmailCampaignAction = { id: crypto.randomUUID(), type: 'task', day: actions.length ? 3 : 0,
                  enabled: true, task_subject: '', task_description: '' };
                setActions([...actions, action]); setActiveActionId(action.id);
              }}>Add follow-up task</button>
              {validation.actions ? <p role="alert" className="text-xs text-cui-danger">{validation.actions}</p> : null}
            </aside>
            <div className="min-w-0 space-y-3">
              {activeAction?.type === 'email' ? <>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-xs font-semibold">Day<input aria-label="Email action day" className="crm-input ml-2 !w-20" type="number" min={0} max={365}
                    value={activeAction.day} onChange={(event) => setActions(actions.map((item) => item.id === activeAction.id ? { ...item, day: event.target.valueAsNumber } : item))} /></label>
                  <details className="relative ml-auto">
                    <summary className="crm-button cursor-pointer list-none">Choose template</summary>
                    <div className="absolute right-0 top-full z-30 mt-2 w-[min(28rem,90vw)] rounded border border-cui-border bg-cui-panel p-3 shadow-panel">
                      <input aria-label="Search email templates" className="crm-input w-full" value={templateSearch}
                        onChange={(event) => setTemplateSearch(event.target.value)} placeholder="Search templates" />
                      <div className="mt-2 flex flex-wrap gap-2">{categories.map((category) => <button type="button" key={category} className="crm-button text-xs"
                        onClick={() => setTemplateCategory(category)}>{category === 'all' ? 'All' : category}</button>)}</div>
                      <button type="button" className="crm-button mt-2 w-full" onClick={(event) => {
                        const template = blankTemplate(); setSelectedTemplate(template);
                        setActions(actions.map((item) => item.id === activeAction.id ? { ...item, subject: '', body: '', preheader,
                          template: { id: template.id, revision: 0, email_design: template.email_design } } : item));
                        event.currentTarget.closest('details')?.removeAttribute('open');
                      }}>Create from scratch</button>
                      <div className="mt-2 max-h-64 space-y-2 overflow-y-auto">{visibleTemplates.map((template) => <button type="button" key={template.id}
                        className="w-full rounded border border-cui-border p-2 text-left hover:bg-cui-light" onClick={(event) => {
                          setSelectedTemplate(template);
                          setActions(actions.map((item) => item.id === activeAction.id ? { ...item, subject: template.subject, body: template.email_body,
                            preheader, template: { id: template.id, revision: template.revision, email_design: template.email_design } } : item));
                          event.currentTarget.closest('details')?.removeAttribute('open');
                        }}><span className="block text-sm font-semibold">{template.name}</span><span className="block truncate text-xs text-cui-muted">{template.subject}</span></button>)}</div>
                    </div>
                  </details>
                </div>
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
                  <label className="text-xs font-semibold">Subject
                    <input aria-label="Email action subject" className={`crm-input mt-1 ${validation[`action:${activeAction.id}`] ? 'border-cui-danger ring-1 ring-cui-danger' : ''}`}
                      maxLength={1000} value={activeAction.subject}
                      onChange={(event) => setActions(actions.map((item) => item.id === activeAction.id ? { ...item, subject: event.target.value } : item))} />
                  </label>
                  <label className="text-xs font-semibold">Preheader
                    <input aria-label="Email action preheader" className="crm-input mt-1" maxLength={250} value={activeAction.preheader}
                      onChange={(event) => setActions(actions.map((item) => item.id === activeAction.id ? { ...item, preheader: event.target.value } : item))} />
                  </label>
                </div>
                <div className="min-h-[42rem] overflow-hidden rounded border border-cui-border">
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
                    settings={<p className="text-xs text-cui-muted">Subject and preheader are edited above the canvas.</p>} />
                </div>
                {validation[`action:${activeAction.id}`] ? <p role="alert" className="text-xs text-cui-danger">{validation[`action:${activeAction.id}`]}</p> : null}
                <div className="flex justify-end"><button type="button" className="crm-button" onClick={() => {
                  setActions(actions.filter((item) => item.id !== activeAction.id)); setActiveActionId(actions.find((item) => item.id !== activeAction.id)?.id ?? '');
                }}>Delete email action</button></div>
              </> : activeAction?.type === 'task' ? <div className={`space-y-3 rounded border p-4 ${validation[`action:${activeAction.id}`] ? 'border-cui-danger' : 'border-cui-border'}`}>
                <label className="block text-xs font-semibold">Day<input aria-label="Task action day" className="crm-input mt-1 w-24" type="number" min={0} max={365}
                  value={activeAction.day} onChange={(event) => setActions(actions.map((item) => item.id === activeAction.id ? { ...item, day: event.target.valueAsNumber } : item))} /></label>
                <label className="block text-xs font-semibold">Task title<input aria-label="Task action title" className="crm-input mt-1" maxLength={240}
                  value={activeAction.task_subject} onChange={(event) => setActions(actions.map((item) => item.id === activeAction.id ? { ...item, task_subject: event.target.value } : item))} /></label>
                <label className="block text-xs font-semibold">Task details<textarea aria-label="Task action details" className="crm-input mt-1" rows={4} maxLength={2000}
                  value={activeAction.task_description} onChange={(event) => setActions(actions.map((item) => item.id === activeAction.id ? { ...item, task_description: event.target.value } : item))} /></label>
                {validation[`action:${activeAction.id}`] ? <p role="alert" className="text-xs text-cui-danger">{validation[`action:${activeAction.id}`]}</p> : null}
              </div> : <p className="rounded border border-dashed border-cui-border p-8 text-center text-sm text-cui-muted">Add an email or follow-up task to begin the sequence.</p>}
            </div>
          </div>
        </CardBody>
      </Card> : null}

      {!loading && step === 'schedule' ? <Card>
        <CardHeader>Schedule & sending rules</CardHeader>
        <CardBody className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2">
            {(['gmail', 'resend'] as const).map((choice) => <button type="button" key={choice}
              className={`rounded border p-4 text-left ${provider === choice ? 'border-cui-primary bg-cui-primary/5' : 'border-cui-border'}`}
              onClick={() => { setProvider(choice); setAcknowledged(false); }}>
              <span className="block font-semibold">{providerLabels[choice]}</span>
              <span className="mt-1 block text-xs text-cui-muted">{choice === 'gmail' ? gmailEmail || 'Agent mailbox' : 'Agency email'}</span>
            </button>)}
          </div>
          <fieldset className="grid gap-3 rounded border border-cui-border p-4 sm:grid-cols-2">
            <legend className="px-2 text-sm font-semibold">Email classification</legend>
            <label className="flex items-start gap-3"><input type="radio" name="campaign-classification" checked={classification === 'marketing'}
              onChange={() => { setClassification('marketing'); setAcknowledged(false); }} /><span><span className="block text-sm font-semibold">Marketing</span>
                <span className="text-xs text-cui-muted">Uses consent, suppression and unsubscribe requirements.</span></span></label>
            <label className="flex items-start gap-3"><input type="radio" name="campaign-classification" checked={classification === 'transactional'}
              onChange={() => { setClassification('transactional'); setAcknowledged(false); }} /><span><span className="block text-sm font-semibold">Transactional</span>
                <span className="text-xs text-cui-muted">For requested service messages tied to an active relationship.</span></span></label>
          </fieldset>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-xs font-semibold">Sender identity
              <input aria-label="Sender identity" className="crm-input mt-1" value={provider === 'gmail' ? gmailEmail || senders : senders}
                readOnly={provider === 'gmail' && Boolean(gmailEmail)}
                onChange={(event) => setSenders(event.target.value)} placeholder={provider === 'gmail' ? gmailEmail || 'Connect Gmail' : 'Agency email'} />
            </label>
            <label className="text-xs font-semibold">Send date & time
              <input aria-label="Campaign send time" type="datetime-local" className="crm-input mt-1" value={sendAt}
                onChange={(event) => setSendAt(event.target.value)} />
            </label>
            <label className="text-xs font-semibold">Daily limit
              <input aria-label="Daily contact limit" type="number" min={1} max={50}
                className={`crm-input mt-1 ${validation.dailyLimit ? 'border-cui-danger ring-1 ring-cui-danger' : ''}`}
                aria-invalid={Boolean(validation.dailyLimit)} value={dailyLimit}
                onChange={(event) => setDailyLimit(event.target.valueAsNumber)} />
              {validation.dailyLimit ? <span role="alert" className="mt-1 block text-xs text-cui-danger">{validation.dailyLimit}</span> : null}
            </label>
            <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={trackingEnabled}
              onChange={(event) => setTrackingEnabled(event.target.checked)} /> Track opens and clicks when supported</label>
          </div>
          <fieldset className="grid gap-2 rounded border border-cui-border p-4 sm:grid-cols-2">
            <legend className="px-2 text-sm font-semibold">Stop campaign when</legend>
            {([
              ['reply', 'The contact replies'],
              ['unsubscribe', 'The contact unsubscribes'],
              ['stage_change', 'The lead stage changes'],
              ['appointment', 'An appointment is booked'],
            ] as const).map(([key, label]) => <label key={key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={stopConditions[key]} onChange={(event) => setStopConditions({ ...stopConditions, [key]: event.target.checked })} />{label}
            </label>)}
          </fieldset>
          <label className="flex items-start gap-2 rounded border border-cui-border p-3 text-sm">
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            {trigger.type === 'manual' ? 'Activate campaign at launch' : 'Activate automatically for matching future trigger events'}
          </label>
          {validation.provider ? <p role="alert" className="text-sm text-cui-danger">{validation.provider}</p> : null}
          {!readiness[provider] ? <div className="flex items-center gap-2 rounded border border-cui-warning/50 bg-cui-warning/10 p-3 text-sm">
            <CircleAlert size={16} className="shrink-0" /><span>{providerLabels[provider]} needs connection or deployment setup before sending. Your campaign can still be saved.</span>
            <InfoHint label={`${providerLabels[provider]} setup`}>Configure {providerLabels[provider]} from My Account or workspace settings. Drafts and previews remain available.</InfoHint>
          </div> : null}
        </CardBody>
      </Card> : null}

      {!loading && step === 'review' ? <Card>
        <CardHeader>Review & launch</CardHeader>
        <CardBody className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded border border-cui-border p-3"><p className="text-xs text-cui-muted">Audience</p><p className="font-semibold">{selectedAudience.length} recipients</p></div>
            <div className="rounded border border-cui-border p-3"><p className="text-xs text-cui-muted">Provider</p><p className="font-semibold">{providerLabels[provider]}</p></div>
            <div className="rounded border border-cui-border p-3"><p className="text-xs text-cui-muted">Classification</p><p className="font-semibold capitalize">{classification}</p></div>
          </div>
          <div className="rounded border border-cui-border p-4">
            <h3 className="mb-3 text-sm font-semibold">Readiness</h3>
            <ul className="space-y-2 text-sm">
              <li className="flex items-center gap-2">{selectedAudience.length ? <Check size={16} className="text-cui-success" /> : <CircleAlert size={16} />} Audience selected</li>
              <li className="flex items-center gap-2">{actions.some((action) => action.enabled) ? <Check size={16} className="text-cui-success" /> : <CircleAlert size={16} />} At least one action complete</li>
              <li className="flex items-center gap-2">{messages.length === selectedAudience.length && messages.length ? <Check size={16} className="text-cui-success" /> : <CircleAlert size={16} />} Recipient previews prepared</li>
              <li className="flex items-center gap-2">{readiness[provider] ? <Check size={16} className="text-cui-success" /> : <CircleAlert size={16} className="text-cui-warning" />} {providerLabels[provider]} ready {readiness[provider] ? '' : '— review before launch'}</li>
              <li className="flex items-center gap-2">{enabled ? <Check size={16} className="text-cui-success" /> : <CircleAlert size={16} className="text-cui-danger" />} Campaign activated</li>
            </ul>
          </div>
          {classification === 'marketing' ? <p className="rounded border border-cui-warning/40 bg-cui-warning/10 p-3 text-sm">
            Marketing email requires permission, suppression handling and unsubscribe links. Confirm recipient eligibility before launch.
          </p> : <p className="rounded border border-cui-border bg-cui-light p-3 text-sm">
            Transactional messages must relate to a requested service or existing relationship.
          </p>}
          {activeMessage ? <div className="grid min-h-[28rem] gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <div className="max-h-[32rem] overflow-y-auto rounded border border-cui-border">
              {messages.map((message) => {
                const lead = selectedAudience.find((item) => item.id === recipientId(message));
                return <button type="button" key={recipientId(message)} className={`block w-full border-b border-cui-border p-3 text-left ${recipientId(message) === recipientId(activeMessage) ? 'bg-cui-primary/10' : ''}`}
                  onClick={() => setActiveMessageId(recipientId(message))}>
                  <span className="block truncate text-sm font-semibold">{lead?.full_name}</span>
                  <span className="block truncate text-xs text-cui-muted">{lead?.email}</span>
                </button>;
              })}
            </div>
            <div className="space-y-3">
              <label className="block text-xs font-semibold">Subject<input className="crm-input mt-1" value={activeMessage.subject}
                maxLength={180} onChange={(event) => updateMessage({ subject: event.target.value })} /></label>
              <label className="block text-xs font-semibold">Message<textarea className="crm-input mt-1" rows={7} value={activeMessage.body}
                maxLength={10000} onChange={(event) => updateMessage({ body: event.target.value })} /></label>
              <EmailDesignPreview body={activeMessage.body} design={selectedTemplate?.email_design} formatting={{ preheader }} />
            </div>
          </div> : null}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
            I reviewed the audience, {classification} classification, provider and each preview.
          </label>
        </CardBody>
      </Card> : null}

      <footer className="sticky bottom-3 flex flex-wrap items-center justify-between gap-2 rounded border border-cui-border bg-cui-panel p-3 shadow-card">
        <button type="button" className="crm-button" disabled={step === 'audience'} onClick={() => {
          const index = builderSteps.findIndex((item) => item.id === step);
          const previous = builderSteps[index - 1]; if (previous) setStep(previous.id);
        }}><ArrowLeft size={15} /> Back</button>
        <div className="flex gap-2">
          <button type="button" className="crm-button" disabled={busy} onClick={() => void saveDraft()}>Save draft</button>
          {step !== 'review' ? <button type="button" className="crm-button-primary"
            onClick={() => {
              if (!validateStep(step)) return;
              if (step === 'schedule') { void prepareMessages(); return; }
              const index = builderSteps.findIndex((item) => item.id === step);
              const next = builderSteps[index + 1]; if (next) setStep(next.id);
            }}>{preparing ? 'Preparing...' : step === 'schedule' ? 'Prepare previews' : 'Save & continue'} <ArrowRight size={15} /></button>
            :             <button type="button" className="crm-button-primary" disabled={busy || !acknowledged || !actions.some((action) => action.enabled)}
              onClick={() => void launch()}><Send size={15} />{busy ? 'Launching...' : 'Launch campaign'}</button>}
        </div>
      </footer>
    </div>
  </SectionLayout>;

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
