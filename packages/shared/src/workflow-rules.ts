export const CRM_WORKFLOW_EVENTS = [
  'lead.created', 'lead.stage_changed', 'website.submitted', 'message.received', 'service.changed',
  'policy.changed', 'renewal.milestone', 'reminder.due', 'outreach.drafted', 'outreach.accepted', 'outreach.blocked',
  'schedule.once', 'schedule.annual', 'schedule.birthday',
] as const;
export const CRM_WORKFLOW_ACTIONS = ['create_task', 'notify', 'create_note', 'enroll_sequence', 'draft_sequence',
  'assign_lead', 'update_lead_stage', 'add_tag', 'send_website_email', 'send_lead_email', 'send_scheduled_email'] as const;
export type CrmWorkflowEvent = typeof CRM_WORKFLOW_EVENTS[number];
export type CrmWorkflowAction = typeof CRM_WORKFLOW_ACTIONS[number];
export interface CrmWorkflowDefinition {
  schema_version: 1;
  name: string;
  event: CrmWorkflowEvent;
  active: boolean;
  conditions: { sources: string[]; stages: string[]; statuses: string[]; lines: string[]; assignee: string | null; tags?: string[] };
  action: { type: CrmWorkflowAction; content: string; delay_minutes: number; priority: 'low' | 'medium' | 'high'; assignee: string | null };
  schedule?: { date: string; time: string };
}
export interface CrmWorkflowRule { id: string; revision: number; definition: CrmWorkflowDefinition; updated_at: string }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseWorkflowRule(value: unknown): CrmWorkflowRule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The saved workflow rule could not be verified.');
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !uuid.test(row.id) || typeof row.revision !== 'number' || !Number.isInteger(row.revision)
    || row.revision < 1 || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) throw new Error('The saved workflow identity or revision is invalid.');
  return { id: row.id, revision: row.revision, updated_at: row.updated_at, definition: validateWorkflowDefinition(row.definition) };
}
export function validateWorkflowDefinition(value: unknown): CrmWorkflowDefinition {
  const object = (input: unknown, keys: string[]): Record<string, unknown> => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Choose a complete workflow rule.');
    const record = input as Record<string, unknown>;
    if (Object.keys(record).length !== keys.length || Object.keys(record).some((key) => !keys.includes(key))) throw new Error('An unsupported workflow setting was supplied.');
    return record;
  };
  const keys = ['schema_version', 'name', 'event', 'active', 'conditions', 'action'];
  if (value && typeof value === 'object' && !Array.isArray(value) && 'schedule' in value) keys.push('schedule');
  const rule = object(value, keys);
  if (rule.schema_version !== 1 || typeof rule.active !== 'boolean') throw new Error('Choose a supported workflow version and activation state.');
  if (typeof rule.name !== 'string' || !rule.name.trim() || rule.name.trim().length > 100) throw new Error('Rule name must contain 1-100 characters.');
  const event = CRM_WORKFLOW_EVENTS.find((event) => event === rule.event);
  const conditionKeys = ['sources', 'stages', 'statuses', 'lines', 'assignee'];
  if (rule.conditions && typeof rule.conditions === 'object' && !Array.isArray(rule.conditions) && 'tags' in rule.conditions) conditionKeys.push('tags');
  const conditions = object(rule.conditions, conditionKeys);
  const action = object(rule.action, ['type', 'content', 'delay_minutes', 'priority', 'assignee']);
  const type = CRM_WORKFLOW_ACTIONS.find((type) => type === action.type);
  if (!event || !type) throw new Error('Choose a supported event and action.');
  if ((type === 'enroll_sequence' || type === 'draft_sequence') && !['lead.created', 'lead.stage_changed', 'website.submitted'].includes(event)) {
    throw new Error('Sequence actions require a lead or website intake event.');
  }
  if ((type === 'assign_lead' || type === 'update_lead_stage') && !['lead.created', 'lead.stage_changed', 'website.submitted'].includes(event)) {
    throw new Error('Lead actions require a lead or website intake event.');
  }
  if (type === 'send_website_email' && event !== 'website.submitted') throw new Error('Automatic email requires a website submission.');
  if (type === 'send_lead_email' && !['lead.created', 'lead.stage_changed'].includes(event)) throw new Error('Lead email requires a lead event.');
  const scheduled = event === 'schedule.once' || event === 'schedule.annual' || event === 'schedule.birthday';
  if (scheduled !== (type === 'send_scheduled_email')) throw new Error('Scheduled dates require a scheduled email action.');
  let schedule: CrmWorkflowDefinition['schedule'];
  if (scheduled) {
    const input = object(rule.schedule, ['date', 'time']);
    if (typeof input.date !== 'string' || typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) {
      throw new Error('Choose a valid date and Arizona time.');
    }
    const date = event === 'schedule.annual' ? `2000-${input.date}` : input.date;
    if (event === 'schedule.birthday' ? date !== '' : (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 4) === '0000'
      || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)) {
      throw new Error('Choose a valid date and Arizona time.');
    }
    schedule = { date: input.date, time: input.time };
  } else if (rule.schedule !== undefined) throw new Error('Dates apply only to scheduled email.');
  const member = (value: unknown): string | null => {
    if (value === null) return null;
    if (typeof value !== 'string' || !uuid.test(value)) throw new Error('Choose an actual agency member.');
    return value;
  };
  const list = (value: unknown): string[] => {
    if (!Array.isArray(value) || value.length > 20 || value.some((item) => typeof item !== 'string' || !item.trim() || item.trim().length > 100)) throw new Error('Choose at most 20 valid condition values.');
    const values = value.map((item: string) => item.trim().toLowerCase());
    if (new Set(values).size !== values.length) throw new Error('Condition values must not repeat.');
    return values;
  };
  const stages = list(conditions.stages);
  const tags = conditions.tags === undefined ? undefined : list(conditions.tags);
  if (tags && !['send_website_email', 'send_lead_email', 'send_scheduled_email'].includes(type)) throw new Error('Audience tags apply only to email actions.');
  if (stages.some((stage) => !['new', 'contacted', 'quoted', 'negotiation', 'won', 'lost'].includes(stage))) throw new Error('Choose supported pipeline stages.');
  if (typeof action.content !== 'string' || action.content.length > (type === 'create_task' ? 240 : type === 'notify' ? 500 : 2000)) throw new Error('Action text is too long or invalid.');
  if (['create_task', 'notify', 'create_note', 'add_tag'].includes(type) && !action.content.trim()) throw new Error('Provide the action text or tag.');
  if (['enroll_sequence', 'draft_sequence', 'assign_lead'].includes(type) && action.content !== '') throw new Error('This action does not accept text.');
  if (type === 'add_tag' && action.content.trim().length > 100) throw new Error('Tags must contain at most 100 characters.');
  if (type === 'update_lead_stage' && !['new', 'contacted', 'quoted'].includes(action.content)) throw new Error('Choose an active lead stage.');
  if (['send_website_email', 'send_lead_email', 'send_scheduled_email'].includes(type) && !/^[a-z][a-z0-9_]{0,79}:(?:latest|[1-9][0-9]{0,8})$/.test(action.content)) {
    throw new Error('Choose a saved email template.');
  }
  if (typeof action.delay_minutes !== 'number' || !Number.isInteger(action.delay_minutes) || action.delay_minutes < 0 || action.delay_minutes > 10080
    || (type !== 'create_task' && action.delay_minutes !== 0)) throw new Error('Task delay must be 0-10080 whole minutes; other actions have no delay.');
  const priority = action.priority;
  if (priority !== 'low' && priority !== 'medium' && priority !== 'high') throw new Error('Choose a supported task priority.');
  const assignee = member(action.assignee);
  if (type === 'assign_lead' && assignee === null) throw new Error('Choose a member to assign.');
  if (type !== 'create_task' && (priority !== 'medium' || (type !== 'assign_lead' && assignee !== null))) {
    throw new Error('Assignment and priority apply only to task or lead-assignment actions.');
  }
  return { schema_version: 1, name: rule.name.trim(), event, active: rule.active,
    conditions: { sources: list(conditions.sources), stages, statuses: list(conditions.statuses), lines: list(conditions.lines), assignee: member(conditions.assignee),
      ...(tags === undefined ? {} : { tags }) },
    action: { type, content: action.content.trim(), delay_minutes: action.delay_minutes, priority, assignee },
    ...(schedule ? { schedule } : {}) };
}
