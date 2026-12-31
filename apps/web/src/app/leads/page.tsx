'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { MoreHorizontal } from 'lucide-react';
import SectionLayout from '../../components/crm/SectionLayout';
import NewLeadModal from './NewLeadModal';
import PipelineBoard from './PipelineBoard';
import LeadWorkspace from './LeadWorkspace';
import LeadOpportunities from '../../components/crm/LeadOpportunities';
import IntakeRequestDialog from '../../components/crm/IntakeRequestDialog';
import { isActiveLeadStatus, isProspectSource, LEAD_STATUS_LABELS, type LeadStatus, type LostReason } from '../../lib/lead-pipeline';
import { summarizeRecordedLeadPremiums } from '../../lib/lead-premium-summary';
import type { PlanningEstimateReason } from '../../lib/lead-premium-planning';
import TaskSnooze from '../../components/crm/TaskSnooze';
import { agencyInputToIso, endOfAgencyDay, DEFAULT_AGENCY_TIME_ZONE, formatAgencyDateTime } from '../../lib/agency-time';
import { workspaceFetch, workspacePages } from '../../lib/workspace-fetch';
import { useNotifications } from '../../context/NotificationContext';
import { useAgencyTimeZone } from '../../hooks/useAgencyTimeZone';
import { taskRecordHref } from '../../lib/task-links';
import { useUnsavedChanges, useWorkspaceNavigation } from '../../context/WorkspaceNavigationContext';
import dynamic from 'next/dynamic';
import { useStaffAccess, useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import StaffRecordList from '../../components/crm/StaffRecordList';
import OwnerScopeToggle from '../../components/crm/OwnerScopeToggle';
import OpenLeadAssignment from '../../components/crm/OpenLeadAssignment';
import type { OwnerScope } from '../../lib/record-owners';
import * as Dialog from '@radix-ui/react-dialog';

const OpportunityQueue = dynamic(() => import('../../components/crm/OpportunityQueue'));

interface Lead {
  id: string;
  full_name: string;
  industry?: string | null;
  category?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  source: string;
  line_of_business: string;
  status: string;
  created_at: string;
  website?: string | null;
  est_employees?: string | null;
  est_revenue?: string | null;
  risk_exposure?: string | null;
  estimated_premium?: number | string | null;
  forecast_premium?: number | null;
  forecast_inferred?: boolean;
  forecast_issue?: PlanningEstimateReason;
  stage_changed_at?: string | null;
  lost_reason?: string | null;
  form_payload?: Record<string, unknown> | null;
  last_viewed_at?: string | null;
  last_activity_at?: string | null;
  archived_at?: string | null;
  archive_reason?: string | null;
  producer_label?: string | null;
  csr_label?: string | null;
  agent_user_id?: string | null;
}

type OutcomeFilter = 'active' | 'won' | 'lost' | 'inactive' | 'archived';

const ARCHIVE_EXPLANATION =
  'Archived leads are hidden from your lists, counts and dashboards. Their open tasks are closed, reminders are cleared, ' +
  'email sequences are paused and unsent drafts are cancelled. Notes, history and policies are kept, and you can restore them any time from Archived.';

interface NewLeadForm {
  full_name: string;
  phone: string;
  email: string;
  line_of_business: string;
  source: string;
  status: 'new';
}

type PipelineFilter = 'all' | 'prospects' | 'leads';

type ListSortKey = 'name' | 'status' | 'premium' | 'followup' | 'created';

interface PremiumSummary {
  count: number;
  total: number | null;
  missing: number;
  partial_total: number | null;
  estimates: Array<{ id: string; amount: number | null; inferred: boolean; issue?: PlanningEstimateReason }>;
}

const STATUS_PILL_TONES: Record<string, string> = {
  new: 'bg-cui-info/20 text-cui-primary-strong',
  contacted: 'bg-cui-primary-strong/15 text-cui-primary-strong',
  quoted: 'bg-cui-warning/25 text-amber-800',
  won: 'bg-cui-success/20 text-green-700',
  lost: 'bg-cui-danger/15 text-cui-danger',
  inactive: 'bg-cui-light text-cui-muted',
};

function premiumOf(lead: { forecast_premium?: number | null }): number {
  return lead.forecast_premium ?? 0;
}

/** Displays US phone numbers as (xxx) xxx-xxxx regardless of stored format. */
function formatPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  const core = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (core.length !== 10) return value;
  return `(${core.slice(0, 3)}) ${core.slice(3, 6)}-${core.slice(6)}`;
}

interface LeadTaskRow {
  id: string;
  subject: string;
  due_date: string | null;
  status: string;
  related_id: string | null;
  action_href?: string | null;
  updated_at?: string;
}

export default function LeadsPage(): JSX.Element {
  if (useStaffWorkspace() !== 'full') return <StaffRecordList kind="leads" />;
  // useSearchParams requires a Suspense boundary in the app router.
  return (
    <Suspense fallback={null}>
      <LeadsPageInner />
    </Suspense>
  );
}

function LeadsPageInner(): JSX.Element {
  const access = useStaffAccess();
  const canAssignLeads = access.mode === 'legacy' || access.grants['leads.open_assign'] === 'agency' || access.grants['leads.assign'] === 'agency';
  const { navigate } = useWorkspaceNavigation();
  const searchParams = useSearchParams();
  const agency = useAgencyTimeZone();
  const timeZone = agency.timeZone ?? DEFAULT_AGENCY_TIME_ZONE;
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [leadsLoaded, setLeadsLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showNewLead, setShowNewLead] = useState(false);
  const [showIntake, setShowIntake] = useState(searchParams.get('intake') === '1');
  useEffect(() => { if (searchParams.get('intake') === '1') setShowIntake(true); }, [searchParams]);
  const [isCreating, setIsCreating] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [pipelineFilter, setPipelineFilter] = useState<PipelineFilter>('all');
  const requestedView = searchParams.get('view');
  const [viewMode, setViewMode] = useState<'queue' | 'board' | 'list'>(
    requestedView === 'queue' || requestedView === 'list' ? requestedView : 'board',
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('active');
  const outcomeRef = React.useRef<OutcomeFilter>('active');
  outcomeRef.current = outcomeFilter;
  const [ownerScope, setOwnerScope] = useState<OwnerScope>('all');
  const ownerRef = React.useRef<OwnerScope>('all');
  ownerRef.current = ownerScope;
  const [stats, setStats] = useState<{ active: number; won: number; lost: number; inactive: number }>({ active: 0, won: 0, lost: 0, inactive: 0 });
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [premiumResult, setPremiumResult] = useState<{ key: string; summary: PremiumSummary } | null>(null);
  const [premiumError, setPremiumError] = useState<{ key: string; message: string } | null>(null);
  const [premiumSummaryRetry, setPremiumSummaryRetry] = useState(0);
  const [listSearch, setListSearch] = useState('');
  const [listSort, setListSort] = useState<{ key: ListSortKey; dir: 'asc' | 'desc' }>({ key: 'created', dir: 'desc' });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFollowUpAt, setBulkFollowUpAt] = useState('');
  const [leadTasks, setLeadTasks] = useState<LeadTaskRow[]>([]);
  const [leadTasksLoaded, setLeadTasksLoaded] = useState(false);
  const [leadTasksError, setLeadTasksError] = useState<string | null>(null);
  const { unreadMessages } = useNotifications();
  const unreadByLead = unreadMessages.byLead;
  useEffect(() => {
    if (agency.error) setError(agency.error);
  }, [agency.error]);
  const loadingLeadWork = React.useRef(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [editBaseline, setEditBaseline] = useState('');
  const recordedPremiumBaseline = React.useRef<number | string | null | undefined>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const editTrigger = React.useRef<HTMLButtonElement | null>(null);
  const { confirmDiscard, markSaved } = useUnsavedChanges(Boolean(editingLead) && JSON.stringify(editingLead) !== editBaseline);
  const closeEditor = (): void => {
    if (!isSavingEdit && confirmDiscard()) setEditingLead(null);
  };
  const editLead = (lead: Lead, trigger: HTMLButtonElement): void => {
    editTrigger.current = trigger;
    recordedPremiumBaseline.current = lead.estimated_premium;
    setEditBaseline(JSON.stringify(lead));
    setEditError(null);
    setEditingLead(lead);
  };
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [pendingLeadId, setPendingLeadId] = useState<string | null>(null);
  const [opportunitiesRefresh, setOpportunitiesRefresh] = useState(0);
  const openLead = (lead: Lead | null): void => {
    setSelectedLead(lead);
    const url = new URL(window.location.href);
    if (lead) url.searchParams.set('lead', lead.id);
    else { url.searchParams.delete('lead'); url.searchParams.delete('intelligence'); }
    if (url.href !== window.location.href) window.history.replaceState(null, '', url.toString());
  };
  const [newLead, setNewLead] = useState<NewLeadForm>({
    full_name: '',
    phone: '',
    email: '',
    line_of_business: '',
    source: '',
    status: 'new',
  });

  const isProspect = (lead: Lead): boolean => {
    return isProspectSource(lead.source);
  };

  const premiumKey = `${ownerScope}:${pipelineFilter}:${outcomeFilter}`;
  const premiumSummary = premiumResult?.key === premiumKey ? premiumResult.summary : null;
  const premiumSummaryError = premiumError?.key === premiumKey ? premiumError.message : '';
  useEffect(() => {
    let active = true;
    if (!leadsLoaded) return () => { active = false; };
    const params = new URLSearchParams({ owner: ownerScope, audience: pipelineFilter, status: outcomeFilter });
    void workspaceFetch<PremiumSummary>(`/api/leads/planning-estimates?${params}`)
      .then((summary) => { if (active) { setPremiumResult({ key: premiumKey, summary }); setPremiumError(null); } })
      .catch((failure: unknown) => { if (active) setPremiumError({ key: premiumKey, message: failure instanceof Error ? failure.message : 'Estimates could not be loaded.' }); });
    return () => { active = false; };
  }, [ownerScope, pipelineFilter, outcomeFilter, leadsLoaded, leads, premiumSummaryRetry, premiumKey]);

  const forecastByLead = new Map(premiumSummary?.estimates.map((item) => [item.id, item]));
  const filteredLeads = leads.filter((lead) => {
    if (pipelineFilter === 'prospects') {
      return isProspect(lead);
    }

    if (pipelineFilter === 'leads') {
      return !isProspect(lead);
    }

    return true;
  }).map((lead) => ({ ...lead, forecast_premium: forecastByLead.get(lead.id)?.amount ?? null,
    forecast_inferred: forecastByLead.get(lead.id)?.inferred ?? false, forecast_issue: forecastByLead.get(lead.id)?.issue }));

  const prospectCount = leads.filter((lead) => isProspect(lead)).length;
  const leadCount = leads.length - prospectCount;

  const fetchLeadTasks = async (): Promise<void> => {
    if (loadingLeadWork.current) return;
    loadingLeadWork.current = true;
    try {
      const [taskRows, counts] = await Promise.all([
        workspacePages<LeadTaskRow>('/api/tasks?status=open&related_type=lead&sort=due_asc&limit=200', 200, 'offset'),
        workspaceFetch<{ active: number; won: number; lost: number; inactive: number }>('/api/leads/stats'),
      ]);
      setLeadTasks(taskRows);
      setLeadTasksError(null);
      setStats(counts);
      setStatsLoaded(true);
    } catch (failure) {
      setStatsLoaded(false);
      setLeadTasksError(failure instanceof Error ? failure.message : 'Tasks and counts could not be refreshed.');
    } finally {
      loadingLeadWork.current = false;
      setLeadTasksLoaded(true);
    }
  };

  // lead_id -> earliest open task due date (board chips)
  const taskDueByLead = useMemo(() => {
    const map: Record<string, string> = {};
    for (const task of leadTasks) {
      if (!task.related_id || !task.due_date) continue;
      if (!map[task.related_id] || task.due_date < map[task.related_id]) {
        map[task.related_id] = task.due_date;
      }
    }
    return map;
  }, [leadTasks]);

  const leadById = useMemo(() => new Map(leads.map((lead) => [lead.id, lead])), [leads]);

  // Work queue: open lead tasks due today or overdue, worst first.
  // Scoped to currently-loaded active leads so stale or foreign tasks never clutter the queue.
  const queueTasks = useMemo(() => {
    const endOfToday = endOfAgencyDay(new Date(), timeZone);
    return leadTasks
      .filter(
        (task) =>
          task.due_date &&
          task.related_id &&
          leadById.has(task.related_id) &&
          new Date(task.due_date).getTime() <= endOfToday.getTime(),
      )
      .sort((a, b) => new Date(a.due_date ?? 0).getTime() - new Date(b.due_date ?? 0).getTime());
  }, [leadTasks, leadById, timeZone]);

  // List view: search + sort over the pipeline-filtered leads.
  const listLeads = useMemo(() => {
    const query = listSearch.trim().toLowerCase();
    const matched = query
      ? filteredLeads.filter((lead) =>
          [lead.full_name, lead.email, lead.phone, lead.line_of_business, lead.source, lead.status]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(query)),
        )
      : filteredLeads;

    const dir = listSort.dir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      switch (listSort.key) {
        case 'name':
          return a.full_name.localeCompare(b.full_name) * dir;
        case 'status':
          return a.status.localeCompare(b.status) * dir;
        case 'premium':
          return (premiumOf(a) - premiumOf(b)) * dir;
        case 'followup': {
          const aDue = taskDueByLead[a.id] ?? '9999';
          const bDue = taskDueByLead[b.id] ?? '9999';
          return aDue.localeCompare(bDue) * dir;
        }
        default:
          return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir;
      }
    });
  }, [filteredLeads, listSearch, listSort, taskDueByLead]);

  const toggleListSort = (key: ListSortKey): void => {
    setListSort((current) =>
      current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' },
    );
  };

  const toggleSelected = (leadId: string): void => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(leadId)) {
        next.delete(leadId);
      } else {
        next.add(leadId);
      }
      return next;
    });
  };

  const allVisibleSelected = listLeads.length > 0 && listLeads.every((lead) => selectedIds.has(lead.id));

  const toggleSelectAll = (): void => {
    setSelectedIds(allVisibleSelected ? new Set() : new Set(listLeads.map((lead) => lead.id)));
  };

  const selectedLeads = listLeads.filter((lead) => selectedIds.has(lead.id));
  const selectedPremium = summarizeRecordedLeadPremiums(selectedLeads.map((lead) => ({ estimated_premium: lead.forecast_premium })));
  const selectedMissing = selectedPremium.missing + selectedIds.size - selectedLeads.length;

  const runBulk = async (operation: (leadId: string) => Promise<Response>): Promise<void> => {
    setBulkBusy(true);
    setError(null);
    try {
      const ids = [...selectedIds];
      const results = await Promise.allSettled(ids.map((leadId) => operation(leadId)));
      const problems: string[] = [];
      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled' && result.value.ok) continue;
        const name = leadById.get(ids[index])?.full_name ?? 'A lead';
        const reason = result.status === 'fulfilled'
          ? ((await result.value.json().catch(() => ({}))) as { message?: string }).message
          : 'the connection was lost';
        problems.push(`${name}: ${reason ?? 'could not be updated'}`);
      }
      if (problems.length > 0) {
        setError(`${problems.length} of ${results.length} leads were not updated. ${problems.slice(0, 3).join(' · ')}${problems.length > 3 ? ' …' : ''}`);
      }
      setSelectedIds(new Set());
      await Promise.all([fetchLeads(false), fetchLeadTasks()]);
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkSetStatus = async (status: string): Promise<void> => {
    if (!status) return;
    await runBulk((leadId) =>
      fetch(`/api/leads/${encodeURIComponent(leadId)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(status === 'lost' ? { status, lost_reason: 'other' } : { status }),
      }),
    );
  };

  const changeArchive = async (action: 'archive' | 'restore' | 'delete', ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    const subject = ids.length === 1 ? 'this lead' : `${ids.length} leads`;
    if (action === 'archive' && !window.confirm(`Archive ${subject}?\n\n${ARCHIVE_EXPLANATION}`)) return;
    if (action === 'delete') {
      const typed = window.prompt(
        `Permanently delete ${subject}?\n\nThis erases the lead along with its tasks, reminders, calendar items, notes, files, messages, website requests, email drafts and sequences. ` +
        'Records that belong to a linked client account and issued policies are kept with that account. This cannot be undone.\n\nType DELETE to confirm.',
      );
      if (typed === null) return;
      if (typed.trim().toUpperCase() !== 'DELETE') { setError('Nothing was deleted. Type DELETE to confirm a permanent delete.'); return; }
    }
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const messages: string[] = [];
      for (let start = 0; start < ids.length; start += 200) {
        const result = await workspaceFetch<{ message: string }>('/api/leads/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ids: ids.slice(start, start + 200) }),
        });
        messages.push(result.message);
      }
      setNotice(messages.join(' '));
      setSelectedIds(new Set());
      await Promise.all([fetchLeads(false), fetchLeadTasks()]);
    } catch (failure) {
      const verb = action === 'archive' ? 'archived' : action === 'restore' ? 'restored' : 'deleted';
      setError(failure instanceof Error ? failure.message : `The leads could not be ${verb}. Please try again.`);
      await fetchLeads(false);
    } finally {
      setBulkBusy(false);
    }
  };

  const deleteAllArchived = async (): Promise<void> => {
    setError(null);
    try {
      const archived = await workspaceFetch<Lead[]>('/api/leads?status=archived&limit=1000');
      if (archived.length === 0) { setNotice('There are no archived leads to delete.'); return; }
      await changeArchive('delete', archived.map((lead) => lead.id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Archived leads could not be loaded. Please try again.');
    }
  };

  const bulkScheduleFollowUp = async (): Promise<void> => {
    if (!bulkFollowUpAt) return;
    if (!agency.timeZone) { setError(agency.error ?? 'Agency time zone is still loading.'); return; }
    const dueIso = agencyInputToIso(bulkFollowUpAt, timeZone);
    if (!dueIso) { setError('Choose a valid date and time.'); return; }
    await runBulk((leadId) => {
      const lead = leadById.get(leadId);
      return fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: `Follow up with ${lead?.full_name ?? 'lead'}`,
          due_date: dueIso,
          related_type: 'lead',
          related_id: leadId,
        }),
      });
    });
    setBulkFollowUpAt('');
  };

  const openQueueTask = (task: LeadTaskRow): void => {
    const href = taskRecordHref({ ...task, related_type: 'lead' });
    if (task.action_href && href) {
      navigate(href);
      return;
    }
    openLead(task.related_id ? leadById.get(task.related_id) ?? null : null);
  };

  const completeQueueTask = async (task: LeadTaskRow, advance: boolean): Promise<void> => {
    try {
      await workspaceFetch('/api/tasks', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, status: 'completed', expected_updated_at: task.updated_at }),
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to complete task.');
      return;
    }
    await fetchLeadTasks();
    if (advance) {
      const next = queueTasks.find((candidate) => candidate.id !== task.id && candidate.related_id);
      if (next) openQueueTask(next);
      else openLead(null);
    }
  };

  const snoozeQueueTask = async (task: LeadTaskRow, iso: string): Promise<boolean> => {
    try {
      await workspaceFetch('/api/tasks', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, due_date: iso, expected_updated_at: task.updated_at }),
      });
      await fetchLeadTasks();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to snooze task.');
      return false;
    }
  };

  const fetchLeads = async (showLoader = true): Promise<void> => {
    if (showLoader) {
      setLoading(true);
    }
    setError(null);

    try {
      const statusParam = outcomeRef.current === 'active' ? 'open' : outcomeRef.current;
      const res = await fetch(`/api/leads?owner=${ownerRef.current}&status=${statusParam}`, { cache: 'no-store' });
      if (!res.ok) {
        if (showLoader) setLeadsLoaded(false);
        setError('Leads could not be loaded. Refresh the page to try again.');
        return;
      }

      const data = (await res.json()) as Lead[];
      setLeads(data);
      setLeadsLoaded(true);
    } catch {
      if (showLoader) setLeadsLoaded(false);
      setError('We could not reach the CRM. Check your internet connection and try again.');
    } finally {
      if (showLoader) {
        setLoading(false);
      }
    }
  };

  const handlePipelineStatusChange = async (
    leadId: string,
    status: LeadStatus,
    lostReason?: LostReason,
  ): Promise<void> => {
    // Optimistic: move the card immediately, roll back on failure.
    const previous = leads;
    setLeads((current) =>
      current.map((lead) =>
        lead.id === leadId ? { ...lead, status, stage_changed_at: new Date().toISOString() } : lead,
      ),
    );

    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lostReason ? { status, lost_reason: lostReason } : { status }),
      });

      if (!res.ok) {
        const payload = (await res.json().catch(() => ({ message: 'Lead stage could not be updated. Please try again.' }))) as { message?: string };
        setError(payload.message ?? 'Lead stage could not be updated. Please try again.');
        setLeads(previous);
        return;
      }

      // Terminal statuses drop out of the open-leads query on next refresh.
      await fetchLeads(false);
    } catch {
      setError('We could not reach the CRM. Check your internet connection and try again.');
      setLeads(previous);
    }
  };

  useEffect(() => {
    const view = searchParams.get('view');
    if (view === 'queue' || view === 'board' || view === 'list') {
      setViewMode(view);
    } else setViewMode('board');
  }, [searchParams]);

  useEffect(() => {

    void fetchLeadTasks();

    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void fetchLeads(false);
      void fetchLeadTasks();
    }, 30000);

    const refreshOnFocus = (): void => {
      void fetchLeads(false);
    };

    window.addEventListener('focus', refreshOnFocus);

    return () => {
      window.clearInterval(refreshInterval);
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, []);

  // Refetch when switching between active pipeline and terminal outcomes, or the owner view.
  useEffect(() => {
    void fetchLeads(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcomeFilter, ownerScope]);

  // Reacts to ?lead=<id> both on first load and on in-page navigations
  // (e.g. clicking the new-lead banner while already on this page).
  useEffect(() => {
    const leadParam = searchParams.get('lead');
    if (leadParam) setPendingLeadId(leadParam);
  }, [searchParams]);

  // Deep link: /leads?lead=<id> opens the workspace drawer once leads load.
  useEffect(() => {
    if (!pendingLeadId) return;
    const target = leads.find((lead) => lead.id === pendingLeadId);
    if (target) {
      openLead(target);
      setPendingLeadId(null);
      return;
    }
    if (loading) return;
    // Not in the active list (won/lost/inactive or filtered out) — fetch it directly.
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/leads/${encodeURIComponent(pendingLeadId)}`, { cache: 'no-store' });
        if (res.ok && !cancelled) {
          openLead((await res.json()) as Lead);
        }
      } catch {
        // Lead no longer exists; nothing to open.
      } finally {
        if (!cancelled) {
          setPendingLeadId(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingLeadId, leads, loading]);

  const handleCreateLead = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setIsCreating(true);
    setError(null);

    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CRM-Lead-Origin': 'manual' },
      body: JSON.stringify(newLead),
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({ message: 'Lead could not be created. Please try again.' }))) as { message?: string };
      setError(payload.message ?? 'Lead could not be created. Please try again.');
      setIsCreating(false);
      return;
    }

    setShowNewLead(false);
    setNewLead({
      full_name: '',
      phone: '',
      email: '',
      line_of_business: '',
      source: '',
      status: 'new',
    });
    setIsCreating(false);
    await fetchLeads();
  };

  const handleUpdateLead = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!editingLead) return;
    setIsSavingEdit(true);
    setEditError(null);
    try {
      await workspaceFetch('/api/leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editingLead.id, full_name: editingLead.full_name, phone: editingLead.phone,
          email: editingLead.email, address: editingLead.address, line_of_business: editingLead.line_of_business,
          source: editingLead.source, status: editingLead.status,
          ...(editingLead.estimated_premium !== recordedPremiumBaseline.current
            ? { estimated_premium: editingLead.estimated_premium || '0' } : {}) }),
      });
      markSaved();
      setEditingLead(null);
      await fetchLeads(false);
    } catch (failure) {
      setEditError(failure instanceof Error ? failure.message : 'Lead could not be updated. Please try again.');
    } finally {
      setIsSavingEdit(false);
    }
  };


  return (
    <SectionLayout title="Leads">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewLead(true)}
            className="crm-button-primary"
          >
            + New Lead
          </button>
          <details className="relative">
            <summary className="crm-button cursor-pointer list-none" aria-label="More lead actions"><MoreHorizontal className="h-4 w-4" /></summary>
            <div className="absolute left-0 z-20 mt-1 w-44 space-y-1 rounded-lg border border-cui-border bg-white p-1 shadow-lg">
              <Link href="/leads/import" className="crm-button w-full justify-start border-0">Import Center</Link>
              <button type="button" className="crm-button w-full justify-start border-0" onClick={(event) => {
                event.currentTarget.closest('details')?.removeAttribute('open'); setShowIntake(true);
              }}>Intake requests</button>
            </div>
          </details>
        </div>
      </div>

      <div className="mb-4 flex min-w-0 items-center gap-2 text-xs">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pb-1 [&>button]:shrink-0">
        <button
          type="button"
          onClick={() => setPipelineFilter('all')}
          className={`rounded border px-3 py-1.5 font-semibold ${
            pipelineFilter === 'all' ? 'border-cui-primary-strong bg-cui-primary-strong text-white' : 'border-cui-border bg-white text-cui-text'
          }`}
        >
          {outcomeFilter === 'active' ? 'All Active' : `All ${outcomeFilter}`}{!loading && leadsLoaded ? ` (${leads.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setPipelineFilter('prospects')}
          className={`rounded border px-3 py-1.5 font-semibold ${
            pipelineFilter === 'prospects' ? 'border-cui-primary-strong bg-cui-primary-strong text-white' : 'border-cui-border bg-white text-cui-text'
          }`}
        >
          Prospects{!loading && leadsLoaded ? ` (${prospectCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setPipelineFilter('leads')}
          className={`rounded border px-3 py-1.5 font-semibold ${
            pipelineFilter === 'leads' ? 'border-cui-primary-strong bg-cui-primary-strong text-white' : 'border-cui-border bg-white text-cui-text'
          }`}
        >
          Leads{!loading && leadsLoaded ? ` (${leadCount})` : ''}
        </button>

        <span className="mx-1 h-5 w-px bg-cui-border" />

        <details className="relative">
          <summary className="cursor-pointer list-none rounded border border-cui-border bg-white px-3 py-1.5 font-semibold text-cui-text">Other statuses</summary>
          <div className="absolute left-0 z-20 mt-1 w-40 space-y-1 rounded-lg border border-cui-border bg-white p-1 shadow-lg">
          {(
          [
            ['won', 'Won', stats.won, 'text-green-700 border-cui-success/50', 'bg-cui-success text-white border-cui-success'],
            ['lost', 'Lost', stats.lost, 'text-cui-danger border-cui-danger/50', 'bg-cui-danger text-white border-cui-danger'],
            ['inactive', 'Inactive', stats.inactive, 'text-cui-muted border-cui-border', 'bg-cui-muted text-white border-cui-muted'],
          ] as Array<['won' | 'lost' | 'inactive', string, number, string, string]>
        ).map(([key, label, count, idle, selected]) => (
            <button
            key={key}
            type="button"
            onClick={() => {
              if (outcomeFilter === key) {
                setOutcomeFilter('active');
              } else {
                setOutcomeFilter(key);
                setViewMode('list');
              }
            }}
            className={`crm-button w-full justify-start border-0 ${outcomeFilter === key ? selected : idle}`}
            title={`View ${label.toLowerCase()} leads`}
          >
            {label}{statsLoaded ? ` (${count})` : ''}
          </button>
        ))}
          <button
          type="button"
          onClick={() => {
            if (outcomeFilter === 'archived') {
              setOutcomeFilter('active');
            } else {
              setOutcomeFilter('archived');
              setViewMode('list');
            }
          }}
          className={`crm-button w-full justify-start border-0 ${outcomeFilter === 'archived' ? 'bg-[#2f353a] text-white' : 'text-[#2f353a]'}`}
          title="View archived leads"
          aria-label="Archived leads"
        >
          Archived
        </button>
          </div>
        </details>

        <OwnerScopeToggle className="ml-2" value={ownerScope} onChange={setOwnerScope} />

        <div className="ml-auto flex shrink-0 items-center overflow-hidden rounded-lg border border-cui-border">
          <button
            type="button"
            onClick={() => {
              setOutcomeFilter('active');
              setViewMode('queue');
            }}
            className={`px-3 py-1.5 font-semibold ${viewMode === 'queue' ? 'bg-cui-primary-strong text-white' : 'bg-white text-cui-text'}`}
          >
            Queue{leadsLoaded && leadTasksLoaded && !leadTasksError ? ` (${queueTasks.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => {
              setOutcomeFilter('active');
              setViewMode('board');
            }}
            className={`px-3 py-1.5 font-semibold ${viewMode === 'board' ? 'bg-cui-primary-strong text-white' : 'bg-white text-cui-text'}`}
          >
            Board
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`px-3 py-1.5 font-semibold ${viewMode === 'list' ? 'bg-cui-primary-strong text-white' : 'bg-white text-cui-text'}`}
          >
            List
          </button>
        </div>
      </div>
      {leadsLoaded ? <span className="shrink-0 text-right text-cui-muted" role={premiumSummaryError ? 'alert' : 'status'}>
        {premiumSummaryError ? <>{premiumSummaryError}{' '}
          <button type="button" className="underline" onClick={() => setPremiumSummaryRetry((value) => value + 1)}>Retry</button></>
          : !premiumSummary ? 'Est. Loading...'
            : premiumSummary.missing ? <>{premiumSummary.partial_total !== null ? `Est. $${premiumSummary.partial_total.toLocaleString()}` : 'Est. unavailable'}<span className="block">{premiumSummary.missing} unavailable</span></>
              : premiumSummary.total === null ? 'Est. unavailable' : `Est. $${premiumSummary.total.toLocaleString()}`}
      </span> : null}
      </div>

      {outcomeFilter !== 'active' ? (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-cui-border bg-cui-light px-3 py-2 text-sm text-cui-muted">
          Viewing <span className="font-bold uppercase">{outcomeFilter}</span> leads.
          {outcomeFilter === 'archived' ? <span>Restore a lead to bring it back to your lists. Paused email sequences stay paused until you resume them.</span> : null}
          {outcomeFilter === 'archived' && leads.length > 0 ? (
            <button
              type="button"
              onClick={() => void deleteAllArchived()}
              disabled={bulkBusy}
              className="ml-auto rounded-lg border border-cui-danger bg-white px-2.5 py-1 text-xs font-bold text-[#c23934] hover:bg-cui-danger/10 disabled:opacity-50"
            >
              Delete all archived permanently
            </button>
          ) : null}
          <button type="button" onClick={() => setOutcomeFilter('active')} className="font-semibold text-cui-primary-strong hover:underline">
            Back to active pipeline
          </button>
        </div>
      ) : null}

      {error || leadTasksError ? <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cui-danger/30 bg-cui-danger/5 px-3 py-2 text-sm text-cui-danger">
        {error ? <span>{error}</span> : null}
        {leadTasksError ? <span>{leadTasksError}</span> : null}
        {!loading && !leadsLoaded ? <button type="button" className="font-semibold underline" onClick={() => void fetchLeads()}>Retry leads</button> : null}
        {leadTasksError ? <button type="button" className="font-semibold underline" onClick={() => void fetchLeadTasks()}>Retry tasks</button> : null}
      </div> : null}
      {notice ? (
        <div role="status" className="mb-3 flex items-start gap-2 rounded-lg border border-cui-success/40 bg-cui-success/10 px-3 py-2 text-sm text-[#2f6b45]">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs font-semibold hover:underline">Dismiss</button>
        </div>
      ) : null}

      {loading && viewMode !== 'queue' ? <div role="status" aria-label="Loading leads" className="h-24 rounded-xl border border-cui-border bg-slate-50" /> : null}

      {viewMode === 'queue' ? (
        <>
        <div className="rounded-lg border border-cui-border bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-cui-light bg-cui-light px-4 py-2.5">
            <p className="text-sm font-bold text-cui-text">
              Work Queue <span className="font-normal text-cui-muted">— follow-ups due today or overdue</span>
            </p>
            <p className="text-xs font-semibold text-cui-muted">
              {leadTasksError ? 'Queue status unavailable' : leadsLoaded && leadTasksLoaded ? `${queueTasks.length} to work` : 'Checking queue'}
            </p>
          </div>
          {loading || !leadTasksLoaded ? <div aria-busy="true" className="space-y-3 p-4">
            <span role="status" className="sr-only">Loading work queue</span>
            {[0, 1, 2].map((row) => <div key={row} aria-hidden="true" className="h-12 animate-pulse rounded-lg bg-cui-light" />)}
          </div> : !leadsLoaded ? (
            <p className="p-6 text-center text-sm text-cui-muted">Lead records could not be loaded, so this queue cannot be verified.</p>
          ) : queueTasks.length === 0 && !leadTasksError ? (
            <p className="p-6 text-center text-sm text-cui-muted">Queue is clear. Nothing due today — nice work.</p>
          ) : queueTasks.length > 0 ? (
            <ul className="divide-y divide-cui-light">
              {queueTasks.map((task) => {
                const lead = task.related_id ? leadById.get(task.related_id) : undefined;
                const due = task.due_date ? new Date(task.due_date) : null;
                const overdue = due ? due.getTime() < Date.now() : false;
                return (
                  <li key={task.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                        overdue ? 'bg-cui-danger text-white' : 'bg-cui-warning/25 text-amber-800'
                      }`}
                    >
                      {overdue ? 'Overdue' : 'Today'}
                    </span>
                    <button
                      type="button"
                      onClick={() => openQueueTask(task)}
                      disabled={!lead}
                      className="min-w-0 flex-1 text-left disabled:cursor-default"
                    >
                      <p className="truncate text-sm font-semibold text-cui-primary-strong hover:underline">
                        {lead?.full_name ?? 'Unknown lead'}
                      </p>
                      <p className="truncate text-xs text-cui-muted">{task.subject}</p>
                    </button>
                    <span className="shrink-0 text-xs text-cui-muted">
                      {task.due_date ? formatAgencyDateTime(task.due_date, timeZone) : '--'}
                    </span>
                    <details className="relative shrink-0">
                      <summary className="cursor-pointer list-none rounded p-1.5 text-cui-muted hover:bg-cui-light hover:text-cui-text"
                        aria-label={`More actions for ${lead?.full_name ?? task.subject}`}><MoreHorizontal className="h-4 w-4" /></summary>
                      <div className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-cui-border bg-white p-2 shadow-lg">
                        <TaskSnooze subject={task.subject} timeZone={agency.timeZone ?? undefined} onSave={(iso) => snoozeQueueTask(task, iso)} />
                      </div>
                    </details>
                    <button
                      type="button"
                      onClick={() => void completeQueueTask(task, true)}
                      className="shrink-0 rounded-lg bg-cui-success px-2.5 py-1.5 text-xs font-bold text-white hover:brightness-95"
                    >
                      Complete & Next
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <LeadOpportunities owner={ownerScope} audience={pipelineFilter} refreshToken={opportunitiesRefresh} onOpen={setPendingLeadId} />
        <OpportunityQueue initiallyOpen={searchParams.get('reviews') === '1'} />
        </>
      ) : null}

      {!loading && viewMode === 'board' ? (
        <PipelineBoard
          leads={filteredLeads}
          taskDueByLead={taskDueByLead}
          unreadByLead={unreadByLead}
          terminalCounts={statsLoaded ? { won: stats.won, lost: stats.lost, inactive: stats.inactive } : undefined}
          onStatusChange={handlePipelineStatusChange}
          onSelectLead={(lead) => openLead(leads.find((candidate) => candidate.id === lead.id) ?? null)}
        />
      ) : null}

      {!loading && viewMode === 'list' ? (
        <div className="rounded-lg border border-cui-border bg-white shadow-sm">
          <div className="flex flex-wrap items-center gap-3 border-b border-cui-light bg-cui-light px-4 py-2.5">
            <input
              type="search"
              value={listSearch}
              onChange={(event) => setListSearch(event.target.value)}
              placeholder="Search name, email, phone, line, source?"
              className="w-72 max-w-full rounded-lg border border-cui-border bg-white px-3 py-1.5 text-sm"
            />
            <p className="ml-auto text-xs font-semibold text-cui-muted">
              {listLeads.length} of {filteredLeads.length} leads
            </p>
          </div>

          {selectedIds.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2 border-b border-cui-primary-hover/30 bg-cui-primary-strong/10 px-4 py-2">
              <p className="text-sm font-bold text-cui-primary-strong">
                {selectedIds.size} selected
                <span className="ml-1 font-semibold text-cui-muted">({selectedMissing
                  ? `partial · ${selectedMissing} unavailable` : selectedPremium.total === null
                    ? 'unavailable' : `$${selectedPremium.total.toLocaleString()} est.`})</span>
              </p>
              <select
                defaultValue=""
                disabled={bulkBusy}
                onChange={(event) => {
                  const status = event.target.value;
                  event.target.value = '';
                  if (status) void bulkSetStatus(status);
                }}
                className="rounded-lg border border-cui-border bg-white px-2 py-1 text-xs font-semibold text-cui-muted"
              >
                <option value="" disabled>Set status…</option>
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="quoted">Quoted</option>
                <option value="won">Won</option>
                <option value="lost">Lost</option>
                <option value="inactive">Inactive</option>
              </select>
              <div className="flex items-center gap-1">
                <input
                  type="datetime-local"
                  aria-label={`Schedule follow-up - ${timeZone}`}
                  value={bulkFollowUpAt}
                  onChange={(event) => setBulkFollowUpAt(event.target.value)}
                  disabled={bulkBusy || !agency.timeZone}
                  className="rounded-lg border border-cui-border bg-white px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void bulkScheduleFollowUp()}
                  disabled={bulkBusy || !bulkFollowUpAt}
                  className="rounded-lg bg-cui-primary-strong px-2.5 py-1 text-xs font-bold text-white disabled:opacity-50"
                >
                  Schedule follow-up
                </button>
              </div>
              <button
                type="button"
                onClick={() => void changeArchive(outcomeFilter === 'archived' ? 'restore' : 'archive', [...selectedIds])}
                disabled={bulkBusy}
                className="rounded-lg border border-cui-danger/50 bg-white px-2.5 py-1 text-xs font-bold text-cui-danger hover:bg-cui-danger/10 disabled:opacity-50"
              >
                {outcomeFilter === 'archived' ? 'Restore' : 'Archive'}
              </button>
              {outcomeFilter === 'archived' ? (
                <button
                  type="button"
                  onClick={() => void changeArchive('delete', [...selectedIds])}
                  disabled={bulkBusy}
                  className="rounded-lg border border-cui-danger bg-cui-danger px-2.5 py-1 text-xs font-bold text-white hover:bg-[#e04e4d] disabled:opacity-50"
                >
                  Delete permanently
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                disabled={bulkBusy}
                className="ml-auto text-xs font-semibold text-cui-muted hover:underline"
              >
                Clear selection
              </button>
              {bulkBusy ? <span className="text-xs font-semibold text-cui-primary-strong">Working…</span> : null}
            </div>
          ) : null}

          {listLeads.length === 0 ? (
            <div className="p-6 text-center text-sm text-cui-muted">
              {listSearch ? 'No leads match your search.' : 'No leads found.'}
            </div>
          ) : (
            <>
            <p className="mb-2 text-xs text-cui-muted sm:hidden">Swipe horizontally to see more lead details and actions.</p>
            <div role="region" aria-label="Leads table; scroll horizontally for more details and actions" tabIndex={0} className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-cui-primary">
              <table className="w-full min-w-[920px] table-fixed text-left text-sm">
                <thead className="border-b border-[#e1e6ea] bg-cui-light text-xs uppercase tracking-wide text-cui-muted">
                  <tr>
                    <th className="w-10 px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all leads"
                        className="h-4 w-4 cursor-pointer accent-[#20a8d8]"
                      />
                    </th>
                    {(
                      [
                        ['name', 'Lead', true, ''],
                        ['contact', 'Contact', false, 'w-44'],
                        ['status', 'Status', true, 'w-28'],
                        ['premium', 'Est. premium', true, 'w-24'],
                        ['followup', 'Follow-Up', true, 'w-28'],
                        ['source', 'Source', false, 'w-24'],
                        ['created', 'Created', true, 'w-24'],
                        ['actions', '', false, 'w-16'],
                      ] as Array<[string, string, boolean, string]>
                    ).map(([key, label, sortable, width]) => (
                      <th key={key} className={`px-3 py-2.5 font-bold ${width} ${key === 'premium' ? 'text-right' : ''}`}>
                        {sortable ? (
                          <button
                            type="button"
                            onClick={() => toggleListSort(key as ListSortKey)}
                            className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-cui-primary-strong"
                          >
                            {label}
                            {listSort.key === key ? <span>{listSort.dir === 'asc' ? '\u25B2' : '\u25BC'}</span> : null}
                          </button>
                        ) : (
                          label
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-cui-light">
                  {listLeads.map((lead) => {
                    const premium = premiumOf(lead);
                    const dueAt = taskDueByLead[lead.id];
                    const due = dueAt ? new Date(dueAt) : null;
                    const overdue = due ? due.getTime() < Date.now() : false;
                    const dueToday =
                      due && !overdue
                        ? due.getTime() <= new Date(new Date().setHours(23, 59, 59, 999)).getTime()
                        : false;

                    return (
                      <tr
                        key={lead.id}
                        onClick={() => openLead(lead)}
                        className="cursor-pointer transition hover:bg-cui-light/70"
                      >
                        <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(lead.id)}
                            onChange={() => toggleSelected(lead.id)}
                            aria-label={`Select ${lead.full_name}`}
                            className="h-4 w-4 cursor-pointer accent-[#20a8d8]"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={(event) => { event.stopPropagation(); openLead(lead); }}
                            className="block max-w-full truncate text-left font-semibold text-cui-primary-strong"
                          >
                            {lead.full_name}
                          </button>
                          <p className="truncate text-xs text-cui-muted">{lead.line_of_business || 'No line of business'}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="max-w-40 truncate text-cui-text">{formatPhone(lead.phone) || '--'}</p>
                          <p className="max-w-40 truncate text-xs text-cui-muted">{lead.email || '--'}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-bold uppercase ${
                              STATUS_PILL_TONES[lead.status] ?? STATUS_PILL_TONES.new
                            }`}
                          >
                            {LEAD_STATUS_LABELS[lead.status as LeadStatus] ?? lead.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold text-cui-text">
                          {premium > 0 ? <>{`$${premium.toLocaleString()}`}{lead.forecast_issue ? <button type="button"
                            className="block text-xs font-normal text-cui-primary-strong underline" onClick={(event) => {
                              event.stopPropagation();
                              if (lead.forecast_issue === 'missing_coverage') editLead(lead, event.currentTarget);
                              else openLead(lead);
                            }}>{lead.forecast_issue === 'missing_coverage' ? 'Add coverage' : 'Review profile'}</button> : null}</>
                            : lead.forecast_issue ? <button type="button" className="font-normal text-cui-primary-strong underline"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (lead.forecast_issue === 'missing_coverage') editLead(lead, event.currentTarget);
                                else openLead(lead);
                              }}>{lead.forecast_issue === 'missing_coverage' ? 'Add coverage' : 'Review profile'}</button>
                              : <span className="font-normal text-cui-muted">{premiumSummary ? 'Unavailable' : '--'}</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          {due ? (
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                                overdue
                                  ? 'bg-cui-danger text-white'
                                  : dueToday
                                    ? 'bg-cui-warning/25 text-amber-800'
                                    : 'bg-cui-light text-cui-muted'
                              }`}
                            >
                              {overdue
                                ? 'Overdue'
                                : due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                            </span>
                          ) : (
                            <span className="text-xs text-cui-border">--</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="rounded-lg bg-cui-light px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cui-muted">
                            {lead.source || 'unknown'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-cui-muted">
                          {new Date(lead.created_at).toLocaleDateString()}
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs" onClick={(event) => event.stopPropagation()}>
                          <details className="relative ml-auto inline-block text-left">
                            <summary className="cursor-pointer list-none rounded p-1.5 text-cui-muted hover:bg-cui-light hover:text-cui-text"
                              aria-label={`More actions for ${lead.full_name}`}><MoreHorizontal className="h-4 w-4" /></summary>
                            <div className="absolute right-0 z-20 mt-1 w-44 space-y-1 rounded-lg border border-cui-border bg-white p-1 shadow-lg">
                              <Link href={`/clients/workspace?lead=${lead.id}`} className="crm-button w-full justify-start border-0">Open account</Link>
                              <button type="button" className="crm-button w-full justify-start border-0"
                                onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); editLead(lead, event.currentTarget); }}>Edit lead</button>
                              {canAssignLeads && !lead.archived_at && isActiveLeadStatus(lead.status)
                                ? <OpenLeadAssignment id={lead.id} name={lead.full_name} onAssigned={() => void fetchLeads(false)} /> : null}
                              <button type="button" className={`crm-button w-full justify-start border-0 ${lead.archived_at ? '' : 'text-cui-danger'}`}
                                onClick={() => void changeArchive(lead.archived_at ? 'restore' : 'archive', [lead.id])}>
                                {lead.archived_at ? 'Restore lead' : 'Archive lead'}
                              </button>
                              {lead.archived_at ? <button type="button" className="crm-button w-full justify-start border-0 text-cui-danger"
                                onClick={() => void changeArchive('delete', [lead.id])}>Delete permanently</button> : null}
                            </div>
                          </details>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      ) : null}

      {showNewLead ? (
        <NewLeadModal
          onAccountCreated={(accountId) => { setShowNewLead(false); navigate(`/clients/${accountId}`); }}
          onClose={() => setShowNewLead(false)}
          onCreated={(leadId, warning) => {
            setShowNewLead(false);
            if (warning) setError(warning);
            setPendingLeadId(leadId);
            void fetchLeads();
          }}
        />
      ) : null}

      {editingLead ? (
        <Dialog.Root open onOpenChange={(open) => { if (!open) closeEditor(); }}>
          <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-40 max-h-[90vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl"
            onCloseAutoFocus={(event) => {
              if (editTrigger.current?.isConnected) { event.preventDefault(); editTrigger.current.focus(); }
            }}
          >
            <Dialog.Title className="mb-3 text-lg font-bold text-cui-text">Edit Lead</Dialog.Title>
            <form onSubmit={handleUpdateLead} className="space-y-2">
              {editError ? <div role="alert" className="text-sm text-cui-danger">{editError}</div> : null}
              <label className="block text-sm font-semibold">Name
              <input
                required
                type="text"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.full_name}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, full_name: e.target.value } : prev))}
              />
              </label>
              <label className="block text-sm font-semibold">Phone
              <input
                type="text"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.phone || ''}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, phone: e.target.value } : prev))}
              />
              </label>
              <label className="block text-sm font-semibold">Email
              <input
                type="email"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.email || ''}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, email: e.target.value } : prev))}
              />
              </label>
              <label className="block text-sm font-semibold">Line of business
              <input
                type="text"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.line_of_business || ''}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, line_of_business: e.target.value } : prev))}
              />
              </label>
              <label className="block text-sm font-semibold">Source
              <input
                type="text"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.source || ''}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, source: e.target.value } : prev))}
              />
              </label>
              <label className="block text-sm font-semibold">Status
              <select
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.status}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, status: e.target.value } : prev))}
              >
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="quoted">Quoted</option>
                <option value="won">Won</option>
                <option value="lost">Lost</option>
                <option value="inactive">Inactive</option>
              </select>
              </label>
              <label className="block text-sm font-semibold">Recorded premium ($)
              <input
                type="number"
                min="0"
                step="0.01"
                className="w-full rounded-lg border border-cui-border px-3 py-2 text-sm"
                value={editingLead.estimated_premium != null ? String(editingLead.estimated_premium) : ''}
                onChange={(e) => setEditingLead((prev) => (prev ? { ...prev, estimated_premium: e.target.value } : prev))}
              />
              </label>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="w-full rounded-lg bg-cui-primary-strong px-3 py-2 text-sm font-semibold text-white hover:bg-cui-primary-hover disabled:opacity-60"
              >
                {isSavingEdit ? 'Saving Changes...' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={closeEditor}
                disabled={isSavingEdit}
                className="w-full rounded-lg bg-cui-body px-3 py-2 text-sm font-semibold text-cui-muted hover:bg-cui-border"
              >
                Cancel
              </button>
            </form>
          </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}

      {selectedLead ? (
        <LeadWorkspace
          lead={selectedLead}
          onClose={() => openLead(null)}
          onIntakeRequest={() => setShowIntake(true)}
          onChanged={() => {
            void fetchLeads(false);
            void fetchLeadTasks();
            setOpportunitiesRefresh((value) => value + 1);
          }}
        />
      ) : null}
      {showIntake && (!searchParams.get('lead') || selectedLead) ? <IntakeRequestDialog
        target={selectedLead ? { type: 'lead', id: selectedLead.id } : undefined}
        onClose={() => setShowIntake(false)} onReviewed={() => { void fetchLeads(false); void fetchLeadTasks(); }} /> : null}
    </SectionLayout>
  );
}
