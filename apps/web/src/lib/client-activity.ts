import { readableEmail } from './email-text';

export interface ClientActivityTimelineItem {
  id: string;
  category: string;
  title: string;
  detail: string;
  occurredAt: string;
  dateOnly?: boolean;
}

interface ActivityEntry {
  id: string;
  activity_type: string;
  title: string;
  body?: string | null;
  occurred_at?: string | null;
}

interface CommunicationEntry {
  id: string;
  channel: string;
  direction?: string | null;
  subject?: string | null;
  body?: string | null;
  sent_at?: string | null;
}

interface TaskEntry {
  id: string;
  subject: string;
  description?: string | null;
  status?: string | null;
  due_date?: string | null;
  created_at?: string | null;
  completed_at?: string | null;
}

interface EventEntry {
  id: string;
  title?: string | null;
  subject?: string | null;
  event_date?: string | null;
  event_time?: string | null;
  status?: string | null;
}

interface DatedEntry {
  id: string;
  type?: string | null;
  certificate_holder?: string | null;
  status?: string | null;
  description?: string | null;
  created_at?: string | null;
}

export interface ClientActivitySources {
  activities: ActivityEntry[];
  communications: CommunicationEntry[];
  tasks: TaskEntry[];
  events: EventEntry[];
  policies: Array<{ id: string; policy_number?: string | null; carrier?: string | null; line_of_business?: string | null; created_at?: string | null }>;
  claims: Array<{ id: string; claim_number?: string | null; type?: string | null; status?: string | null; description?: string | null; created_at?: string | null }>;
  files: Array<{ id: string; file_name: string; uploaded_at?: string | null }>;
  endorsements: DatedEntry[];
  certificates: DatedEntry[];
}

export function buildClientActivityTimeline(sources: ClientActivitySources): ClientActivityTimelineItem[] {
  const timeline: ClientActivityTimelineItem[] = [];
  const add = (id: string, category: string, title: string, detail: string | null | undefined, timestamp: string | null | undefined): void => {
    if (!timestamp || Number.isNaN(Date.parse(timestamp))) return;
    timeline.push({ id, category, title, detail: detail?.trim() ?? '', occurredAt: timestamp });
  };
  for (const item of sources.activities) {
    const occurred = item.occurred_at ? Date.parse(item.occurred_at) : NaN;
    const duplicate = item.activity_type === 'message_sent' && item.body?.trim() && Number.isFinite(occurred)
      && sources.communications.some((message) => message.direction === 'outbound' && message.sent_at
        && Math.abs(Date.parse(message.sent_at) - occurred) <= 120_000
        && (message.subject?.trim() === item.body?.trim() || message.body?.trim() === item.body?.trim()));
    const detail = item.activity_type === 'message_sent' && item.body
      ? readableEmail(item.body).text.split('\n').find((line) => line.trim())?.slice(0, 200) : item.body;
    if (!duplicate) add(`activity:${item.id}`, 'Account history', item.title, detail, item.occurred_at);
  }
  for (const item of sources.communications) {
    const direction = item.direction === 'inbound' ? 'Received' : item.direction === 'outbound' ? 'Sent' : 'Logged';
    const detail = item.body ? readableEmail(item.body).text.split('\n').find((line) => line.trim())?.slice(0, 200) : '';
    add(`communication:${item.id}`, 'Communication', `${direction} ${item.channel}${item.subject ? `: ${item.subject}` : ''}`, detail, item.sent_at);
  }
  for (const item of sources.tasks) {
    add(`task:${item.id}`, 'Task', item.subject, [item.status === 'completed' ? 'Completed' : 'Open', item.description].filter(Boolean).join(' - '), item.completed_at ?? item.created_at);
  }
  for (const item of sources.events) {
    const date = item.event_date?.slice(0, 10);
    if (date && !Number.isNaN(Date.parse(`${date}T12:00:00.000Z`))) {
      timeline.push({ id: `event:${item.id}`, category: 'Appointment', title: item.title || item.subject || 'Appointment',
        detail: [item.status, item.event_time].filter(Boolean).join(' - '), occurredAt: `${date}T12:00:00.000Z`, dateOnly: true });
    }
  }
  for (const item of sources.policies) add(`policy:${item.id}`, 'Policy', item.policy_number || 'Policy added', [item.carrier, item.line_of_business].filter(Boolean).join(' - '), item.created_at);
  for (const item of sources.claims) add(`claim:${item.id}`, 'Claim', item.claim_number || item.type || 'Claim updated', [item.status, item.description].filter(Boolean).join(' - '), item.created_at);
  for (const item of sources.files) add(`file:${item.id}`, 'Document', item.file_name, '', item.uploaded_at);
  for (const item of sources.endorsements) add(`endorsement:${item.id}`, 'Endorsement', item.type || 'Endorsement updated', [item.status, item.description].filter(Boolean).join(' - '), item.created_at);
  for (const item of sources.certificates) add(`certificate:${item.id}`, 'Certificate', item.type || item.certificate_holder || 'Certificate updated', [item.status, item.description].filter(Boolean).join(' - '), item.created_at);
  return timeline.sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt) || left.id.localeCompare(right.id));
}
