'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Eye, LayoutTemplate, Mail, Pause, Plus, RefreshCw, Settings, Users } from 'lucide-react';
import type { SalesTemplate } from '@crm/shared';
import SectionLayout from './SectionLayout';
import ContentStudio from './ContentStudio';
import AgencyOutreachSettings from './AgencyOutreachSettings';
import EmailDesignPreview from './EmailDesignPreview';
import InfoHint from '../ui/InfoHint';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { workspaceFetch } from '../../lib/workspace-fetch';

interface Campaign {
  id: string;
  name: string;
  status: string;
  daily_limit: number;
  sender_accounts: string[];
  last_error: string | null;
  created_at: string;
  instantly_campaign_leads?: Array<{ count: number }>;
}

interface CampaignLead {
  id: string;
  full_name: string;
  email: string;
  company?: string | null;
  status: string;
}

interface CampaignResponse {
  campaigns: Campaign[];
  eligibleLeads: CampaignLead[];
  configuration: { ready: boolean; issues: string[] };
  senderDomains: string[];
}

interface CampaignDraft {
  leadId: string;
  name: string;
  email: string;
  subject: string;
  body: string;
  citedSignals: string[];
}

type WorkspaceTab = 'campaigns' | 'studio' | 'settings';
type BuilderStep = 'audience' | 'content' | 'settings' | 'preview';

const builderSteps: Array<{ id: BuilderStep; label: string; icon: typeof Users }> = [
  { id: 'audience', label: 'Audience', icon: Users },
  { id: 'content', label: 'Email', icon: LayoutTemplate },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'preview', label: 'Preview', icon: Eye },
];

function providerStateMessage(status: string): string {
  if (status === 'ready') return 'Paused and ready for provider activation.';
  if (status === 'active') return 'Active';
  if (status === 'paused') return 'Paused';
  if (status === 'creation_unknown' || status === 'activation_unknown' || status === 'pause_unknown') {
    return 'Provider state needs review.';
  }
  if (status === 'setup_failed') return 'Setup needs attention.';
  return status.replace(/_/g, ' ');
}

function campaignSenderAccounts(value: string): string[] {
  return [...new Set(value.split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter(Boolean))];
}

export default function InstantlyCampaignWorkspace(): JSX.Element {
  const [tab, setTab] = useState<WorkspaceTab>('campaigns');
  const [data, setData] = useState<CampaignResponse | null>(null);
  const [templates, setTemplates] = useState<SalesTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [step, setStep] = useState<BuilderStep>('audience');
  const [leadSearch, setLeadSearch] = useState('');
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<SalesTemplate | null>(null);
  const [name, setName] = useState('');
  const [senders, setSenders] = useState('');
  const [dailyLimit, setDailyLimit] = useState(10);
  const [drafts, setDrafts] = useState<CampaignDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState('');
  const [preparing, setPreparing] = useState(false);

  const loadTemplates = useCallback(async (): Promise<void> => {
    const result = await workspaceFetch<{ templates: SalesTemplate[] }>('/api/sales-templates');
    setTemplates(result.templates.filter((template) => !template.archived));
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError('');
    try {
      const [campaignData] = await Promise.all([
        workspaceFetch<CampaignResponse>('/api/instantly/campaigns'),
        loadTemplates(),
      ]);
      setData(campaignData);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Campaigns could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [loadTemplates]);

  useEffect(() => {
    void refresh();
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested === 'studio' || requested === 'settings') setTab(requested);
  }, [refresh]);

  const leads = useMemo(() => (data?.eligibleLeads ?? []).filter((lead) =>
    `${lead.full_name} ${lead.email} ${lead.company ?? ''}`.toLowerCase().includes(leadSearch.toLowerCase())), [data, leadSearch]);
  const visibleTemplates = useMemo(() => templates.filter((template) =>
    `${template.name} ${template.category}`.toLowerCase().includes(templateSearch.toLowerCase())), [templates, templateSearch]);
  const activeDraft = drafts.find((draft) => draft.leadId === activeDraftId) ?? drafts[0] ?? null;
  const senderList = campaignSenderAccounts(senders);

  const toggleLead = (id: string): void => {
    setDrafts([]);
    setActiveDraftId('');
    setSelectedLeadIds((current) => current.includes(id)
      ? current.filter((value) => value !== id)
      : current.length < 100 ? [...current, id] : current);
  };

  const openBuilder = (): void => {
    setCreating(true);
    setStep('audience');
    setSelectedLeadIds([]);
    setSelectedTemplate(null);
    setName('');
    setSenders('');
    setDailyLimit(10);
    setDrafts([]);
    setActiveDraftId('');
    setError('');
    setNotice('');
  };

  const useTemplate = (template: SalesTemplate): void => {
    setSelectedTemplate(template);
    setDrafts([]);
    setCreating(true);
    setTab('campaigns');
    setStep('content');
  };

  const prepareDrafts = async (): Promise<void> => {
    if (!selectedTemplate || !selectedLeadIds.length || preparing) return;
    setPreparing(true);
    setError('');
    setNotice('');
    const byId = new Map((data?.eligibleLeads ?? []).map((lead) => [lead.id, lead]));
    const prepared: CampaignDraft[] = [];
    try {
      for (let offset = 0; offset < selectedLeadIds.length; offset += 5) {
        const batch = selectedLeadIds.slice(offset, offset + 5);
        const results = await Promise.all(batch.map(async (leadId) => {
          const lead = byId.get(leadId);
          if (!lead) throw new Error('A selected contact is no longer available. Refresh the audience.');
          const rendered = await workspaceFetch<{ subject: string; body: string }>(
            '/api/sales-templates',
            { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                confirmed: true, conversation: `lead:${leadId}`, channel: 'email',
                id: selectedTemplate.id, revision: selectedTemplate.revision,
              }) },
          );
          return {
            leadId, name: lead.full_name, email: lead.email,
            subject: rendered.subject, body: rendered.body,
            citedSignals: [`CRM lead: ${lead.full_name}`, `Template: ${selectedTemplate.name}`],
          };
        }));
        prepared.push(...results);
      }
      setDrafts(prepared);
      setActiveDraftId(prepared[0]?.leadId ?? '');
      setStep('preview');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Campaign previews could not be prepared.');
    } finally {
      setPreparing(false);
    }
  };

  const createCampaign = async (): Promise<void> => {
    if (busy || !data?.configuration.ready || !name.trim() || !senderList.length || !drafts.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await workspaceFetch<{ message: string }>('/api/instantly/campaigns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          senderAccounts: senderList,
          dailyLimit,
          drafts: drafts.map((draft) => ({
            leadId: draft.leadId, subject: draft.subject.trim(), body: draft.body.trim(),
            citedSignals: draft.citedSignals,
          })),
        }),
      });
      setNotice(result.message);
      setCreating(false);
      setDrafts([]);
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The campaign could not be created. Check its state before retrying.');
    } finally {
      setBusy(false);
    }
  };

  const pauseCampaign = async (campaign: Campaign): Promise<void> => {
    if (busy || !window.confirm('Pause this campaign now?')) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await workspaceFetch(`/api/instantly/campaigns/${encodeURIComponent(campaign.id)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pause' }),
      });
      setNotice('Campaign paused.');
      await refresh();
    } catch (failure) {
      await refresh();
      setError(failure instanceof Error ? failure.message : 'Pausing could not be confirmed. Check the provider before retrying.');
    } finally {
      setBusy(false);
    }
  };

  const updateActiveDraft = (changes: Partial<CampaignDraft>): void => {
    if (!activeDraft) return;
    setDrafts((current) => current.map((draft) => draft.leadId === activeDraft.leadId ? { ...draft, ...changes } : draft));
  };

  return <SectionLayout title="Campaigns">
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="crm-tabs" role="tablist" aria-label="Campaign workspace">
          <button type="button" className="crm-tab" role="tab" aria-selected={tab === 'campaigns'} onClick={() => setTab('campaigns')}>Campaigns</button>
          <button type="button" className="crm-tab" role="tab" aria-selected={tab === 'studio'} onClick={() => setTab('studio')}>Studio</button>
          <Link className="crm-tab" href="/outreach">Delivery</Link>
          <button type="button" className="crm-tab" role="tab" aria-selected={tab === 'settings'} onClick={() => setTab('settings')}>Settings</button>
        </div>
        {tab === 'campaigns' && !creating ? <button type="button" className="crm-button-primary" onClick={openBuilder} disabled={loading}>
          <Plus size={16} aria-hidden="true" /> New campaign
        </button> : null}
      </div>

      {error ? <p role="alert" className="rounded border border-cui-danger/40 bg-cui-danger/10 p-3 text-sm text-cui-danger">{error}</p> : null}
      {notice ? <p role="status" className="rounded border border-cui-success/40 bg-cui-success/10 p-3 text-sm text-cui-text">{notice}</p> : null}

      {tab === 'studio' ? <ContentStudio showChooser onUse={useTemplate} /> : null}
      {tab === 'settings' ? <AgencyOutreachSettings section="sending" /> : null}
      {tab === 'campaigns' && !creating ? <>
        <Card>
          <CardHeader actions={<button type="button" className="crm-button" onClick={() => void refresh()} disabled={loading || busy}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>}>Campaigns</CardHeader>
          <CardBody className="p-0">
            {loading ? <p role="status" className="p-5 text-sm text-cui-muted">Loading campaigns...</p> : null}
            {!loading && !data?.campaigns.length ? <p className="p-5 text-sm text-cui-muted">No campaigns yet.</p> : null}
            {(data?.campaigns ?? []).map((campaign) => {
              const count = campaign.instantly_campaign_leads?.[0]?.count ?? 0;
              return <div key={campaign.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-cui-border p-4 last:border-b-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Mail size={17} className="text-cui-primary" aria-hidden="true" />
                    <p className="font-semibold text-cui-text">{campaign.name}</p>
                    <span className="rounded bg-cui-light px-2 py-0.5 text-xs font-semibold text-cui-muted">{providerStateMessage(campaign.status)}</span>
                  </div>
                  <p className="mt-1 text-xs text-cui-muted">{count} contacts · {campaign.daily_limit}/day · {campaign.sender_accounts.join(', ')}</p>
                  {campaign.last_error ? <p className="mt-2 text-xs text-cui-danger">Provider action required.</p> : null}
                </div>
                {campaign.status === 'active' ? <button type="button" className="crm-button" disabled={busy} onClick={() => void pauseCampaign(campaign)}>
                  <Pause size={15} aria-hidden="true" /> Pause
                </button> : null}
              </div>;
            })}
          </CardBody>
        </Card>
      </> : null}

      {tab === 'campaigns' && creating ? <Card>
        <CardHeader actions={<button type="button" className="crm-button" disabled={busy} onClick={() => { if (!busy && (!drafts.length || window.confirm('Discard this campaign draft?'))) setCreating(false); }}>
          <ArrowLeft size={15} aria-hidden="true" /> Campaigns
        </button>}>{name.trim() || 'New campaign'}</CardHeader>
        <CardBody className="space-y-5">
          <div className="crm-tabs" role="tablist" aria-label="Campaign setup">
            {builderSteps.map(({ id, label, icon: Icon }, index) => <button key={id} type="button" className="crm-tab" role="tab" aria-selected={step === id}
              onClick={() => setStep(id)} disabled={busy}>
              <Icon size={15} aria-hidden="true" /> {index + 1}. {label}
            </button>)}
          </div>

          {step === 'audience' ? <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="min-w-0 flex-1 text-xs font-semibold">Find contacts
                <input className="crm-input mt-1 w-full" value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)}
                  placeholder="Search name, email or company" />
              </label>
              <button type="button" className="crm-button" disabled={!leads.length} onClick={() => {
                setSelectedLeadIds(leads.slice(0, 100).map((lead) => lead.id)); setDrafts([]);
              }}>Select {Math.min(leads.length, 100)}</button>
              {selectedLeadIds.length ? <button type="button" className="crm-button" onClick={() => { setSelectedLeadIds([]); setDrafts([]); }}>Clear</button> : null}
            </div>
            <p className="text-xs text-cui-muted">{selectedLeadIds.length} selected · {data?.eligibleLeads.length ?? 0} eligible</p>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {leads.map((lead) => <label key={lead.id} className="flex cursor-pointer items-start gap-3 rounded border border-cui-border p-3 hover:bg-cui-light">
                <input type="checkbox" checked={selectedLeadIds.includes(lead.id)} onChange={() => toggleLead(lead.id)}
                  disabled={!selectedLeadIds.includes(lead.id) && selectedLeadIds.length >= 100} />
                <span className="min-w-0"><span className="block truncate text-sm font-semibold">{lead.full_name}</span>
                  <span className="block truncate text-xs text-cui-muted">{lead.company || lead.email}</span></span>
              </label>)}
            </div>
            {!leads.length && !loading ? <p className="text-sm text-cui-muted">No eligible contacts match.</p> : null}
            <div className="flex justify-end"><button type="button" className="crm-button-primary" disabled={!selectedLeadIds.length}
              onClick={() => setStep('content')}>Next</button></div>
          </div> : null}

          {step === 'content' ? <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="min-w-0 flex-1 text-xs font-semibold">Find an email design
                <input className="crm-input mt-1 w-full" value={templateSearch} onChange={(event) => setTemplateSearch(event.target.value)}
                  placeholder="Search saved email designs" />
              </label>
              <button type="button" className="crm-button self-end" onClick={() => setTab('studio')}>
                <LayoutTemplate size={15} aria-hidden="true" /> Campaign Studio
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {visibleTemplates.map((template) => <button type="button" key={template.id}
                aria-pressed={selectedTemplate?.id === template.id}
                className={`rounded border p-3 text-left ${selectedTemplate?.id === template.id ? 'border-cui-primary bg-cui-primary/5' : 'border-cui-border hover:bg-cui-light'}`}
                onClick={() => { setSelectedTemplate(template); setDrafts([]); }}>
                <span className="block text-sm font-semibold">{template.name}</span>
                <span className="mt-1 block truncate text-xs text-cui-muted">{template.subject}</span>
              </button>)}
            </div>
            {selectedTemplate ? <EmailDesignPreview body={selectedTemplate.email_body} design={selectedTemplate.email_design} /> : null}
            <div className="flex justify-between">
              <button type="button" className="crm-button" onClick={() => setStep('audience')}>Back</button>
              <button type="button" className="crm-button-primary" disabled={!selectedTemplate} onClick={() => setStep('settings')}>Next</button>
            </div>
          </div> : null}

          {step === 'settings' ? <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-xs font-semibold">Campaign name
                <input aria-label="Campaign name" className="crm-input mt-1 w-full" maxLength={120} value={name}
                  onChange={(event) => setName(event.target.value)} placeholder="June commercial follow-up" />
              </label>
              <label className="text-xs font-semibold">Daily contact limit
                <input aria-label="Daily contact limit" className="crm-input mt-1 w-full" type="number" min={1} max={50} value={dailyLimit}
                  onChange={(event) => setDailyLimit(event.target.valueAsNumber)} />
              </label>
            </div>
            <label className="block text-xs font-semibold">Dedicated sender mailboxes
              <textarea aria-label="Dedicated sender mailboxes" className="crm-input mt-1 w-full" rows={3} value={senders}
                onChange={(event) => setSenders(event.target.value)} placeholder="sender@example.com" />
            </label>
            <div className="flex items-center gap-2 text-xs text-cui-muted">
              <span>{senderList.length} sender{senderList.length === 1 ? '' : 's'}</span>
              {data?.senderDomains.length ? <InfoHint label="Allowed campaign sender domains">{data.senderDomains.join(', ')}</InfoHint> : null}
            </div>
            {!data?.configuration.ready ? <div role="alert" className="flex items-center gap-2 text-sm text-cui-danger">
              <span>Campaign setup is incomplete.</span>
              <InfoHint label="Campaign setup required">{data?.configuration.issues.join(' ') || 'Campaign provider configuration is unavailable.'}</InfoHint>
            </div> : null}
            <div className="flex justify-between">
              <button type="button" className="crm-button" onClick={() => setStep('content')}>Back</button>
              <button type="button" className="crm-button-primary"
                disabled={!name.trim() || !senderList.length || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 50
                  || !selectedTemplate || !selectedLeadIds.length}
                onClick={() => void prepareDrafts()}>{preparing ? 'Preparing...' : 'Preview campaign'}</button>
            </div>
          </div> : null}

          {step === 'preview' ? <div className="space-y-4">
            {preparing ? <p role="status" className="text-sm text-cui-muted">Preparing campaign previews...</p> : null}
            {!preparing && activeDraft ? <div className="grid min-h-[32rem] gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
              <div className="max-h-[36rem] overflow-y-auto rounded border border-cui-border">
                {drafts.map((draft) => <button type="button" key={draft.leadId}
                  className={`block w-full border-b border-cui-border px-3 py-2 text-left last:border-b-0 ${draft.leadId === activeDraft.leadId ? 'bg-cui-primary/10' : 'hover:bg-cui-light'}`}
                  onClick={() => setActiveDraftId(draft.leadId)}>
                  <span className="block truncate text-sm font-semibold">{draft.name}</span>
                  <span className="block truncate text-xs text-cui-muted">{draft.email}</span>
                </button>)}
              </div>
              <div className="min-w-0 space-y-3">
                <label className="block text-xs font-semibold">Subject
                  <input aria-label={`Subject for ${activeDraft.name}`} className="crm-input mt-1 w-full" maxLength={180}
                    value={activeDraft.subject} onChange={(event) => updateActiveDraft({ subject: event.target.value })} />
                </label>
                <label className="block text-xs font-semibold">Message
                  <textarea aria-label={`Message for ${activeDraft.name}`} className="crm-input mt-1 w-full" rows={8} maxLength={10000}
                    value={activeDraft.body} onChange={(event) => updateActiveDraft({ body: event.target.value })} />
                </label>
                <EmailDesignPreview body={activeDraft.body} design={selectedTemplate?.email_design} />
              </div>
            </div> : !preparing ? <p className="text-sm text-cui-muted">Prepare the previews before creating the campaign.</p> : null}
            <div className="flex flex-wrap justify-between gap-2">
              <button type="button" className="crm-button" disabled={busy} onClick={() => setStep('settings')}>Back</button>
              <button type="button" className="crm-button-primary" disabled={busy || !data?.configuration.ready || !drafts.length
                || drafts.some((draft) => !draft.subject.trim() || !draft.body.trim())}
                onClick={() => void createCampaign()}>{busy ? 'Creating...' : 'Create paused campaign'}</button>
            </div>
          </div> : null}
        </CardBody>
      </Card> : null}
    </div>
  </SectionLayout>;
}
