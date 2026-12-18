import { describe, expect, it } from 'vitest';
import { buildClientActivityTimeline } from './client-activity';

describe('account activity timeline', () => {
  it('orders different record types and avoids duplicate sent-message activity', () => {
    const items = buildClientActivityTimeline({
      activities: [
        { id: 'a', activity_type: 'message_sent', title: 'Sent', body: 'Renewal', occurred_at: '2026-03-01T10:00:00Z' },
        { id: 'b', activity_type: 'tag_create', title: 'Added tag', occurred_at: '2026-03-02T10:00:00Z' },
      ],
      communications: [{ id: 'm', channel: 'email', direction: 'outbound', subject: 'Renewal', body: 'Hello\nSignature', sent_at: '2026-03-01T10:00:00Z' }],
      tasks: [{ id: 't', subject: 'Call', status: 'open', created_at: '2026-03-03T09:00:00Z' }],
      events: [{ id: 'e', title: 'Review', event_date: '2026-03-05' }],
      policies: [], claims: [], files: [], endorsements: [], certificates: [],
    });
    expect(items.map((item) => item.id)).toEqual(['event:e', 'task:t', 'activity:b', 'communication:m']);
    expect(items[3].detail).toBe('Hello');
  });

  it('omits records without a valid date', () => {
    expect(buildClientActivityTimeline({
      activities: [{ id: 'a', activity_type: 'note', title: 'Note', occurred_at: 'invalid' }],
      communications: [], tasks: [], events: [], policies: [], claims: [], files: [], endorsements: [], certificates: [],
    })).toEqual([]);
  });

  it('retains sent activity when the matching message is unavailable', () => {
    const items = buildClientActivityTimeline({
      activities: [{ id: 'a', activity_type: 'message_sent', title: 'Sent', body: 'Renewal', occurred_at: '2026-03-01T10:00:00Z' }],
      communications: [], tasks: [], events: [], policies: [], claims: [], files: [], endorsements: [], certificates: [],
    });
    expect(items.map((item) => item.id)).toEqual(['activity:a']);
  });
});
