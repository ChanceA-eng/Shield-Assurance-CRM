import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { loadDashboardUnreadRadar } from './dashboard-unread-radar';

const actor = '11111111-1111-4111-8111-111111111111';
const client = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

it('returns independently counted unread, known-minimum waiting and uncertain states', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: { unread: 2, waiting: 1, uncertain: 0, previews: [
    { conversation_key: `client:${client}`, name: 'Client', snippet: 'Hello', subject: '', channel: 'email', sent_at: null, unread: true, reply_status: 'waiting' },
  ] }, error: null });
  const result = await loadDashboardUnreadRadar({ rpc } as unknown as SupabaseClient, actor);
  expect(rpc).toHaveBeenCalledWith('dashboard_unread_radar', { p_actor: actor, p_agent: actor });
  expect(result).toEqual({ unread: 2, waiting: { status: 'known_minimum', count: 1 }, uncertain: 0, channels: ['email', 'sms'],
    previews: [{ key: `client:${client}`, href: `/communication?conversation=client%3A${client}`,
      name: 'Client', snippet: 'Hello', timestamp: null, unread: true, replyStatus: 'waiting' }] });
});

it('allows read previews and exposes uncertain reply status separately', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: { unread: 0, waiting: 0, uncertain: 1, previews: [
    { conversation_key: `client:${client}`, name: 'Client', snippet: 'Hello', subject: '', channel: 'email',
      sent_at: '2026-01-01T00:00:00Z', unread: false, reply_status: 'uncertain' },
  ] }, error: null });
  const result = await loadDashboardUnreadRadar({ rpc } as unknown as SupabaseClient, actor);
  expect(result.uncertain).toBe(1);
  expect(result.previews[0]).toMatchObject({ unread: false, replyStatus: 'uncertain' });
});

it('fails closed on invalid input and malformed or unauthorized-looking results', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: { unread: 1, waiting: 0, uncertain: 0, previews: [
    { conversation_key: 'unmatched:private@example.test', name: 'Private', snippet: '', subject: '', channel: 'email', sent_at: null, unread: true, reply_status: null },
  ] }, error: null });
  const db = { rpc } as unknown as SupabaseClient;
  await expect(loadDashboardUnreadRadar(db, 'invalid')).rejects.toThrow('valid agent');
  expect(rpc).not.toHaveBeenCalled();
  await expect(loadDashboardUnreadRadar(db, actor)).rejects.toThrow('could not be loaded');
  rpc.mockResolvedValue({ data: { unread: 0, waiting: 0, uncertain: 0, previews: [
    { conversation_key: `client:${client}`, name: 'Client', snippet: '', subject: '', channel: 'email', sent_at: null, unread: false, reply_status: 'waiting' },
  ] }, error: null });
  await expect(loadDashboardUnreadRadar(db, actor)).rejects.toThrow('could not be loaded');
  rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Conversation access is required.' } });
  await expect(loadDashboardUnreadRadar(db, actor)).rejects.toMatchObject({ status: 403 });
});

it('shows the email topic or the first message line without quoted signatures', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: { unread: 1, waiting: 0, uncertain: 0, previews: [
    { conversation_key: `client:${client}`, name: 'Client', snippet: 'Checking\n\n*Agent Name*\n*Principal Agent*',
      subject: 'Re: Policy review', channel: 'email', sent_at: null, unread: true, reply_status: null },
  ] }, error: null });
  const db = { rpc } as unknown as SupabaseClient;
  expect((await loadDashboardUnreadRadar(db, actor)).previews[0]?.snippet).toBe('Re: Policy review');
  rpc.mockResolvedValueOnce({ data: { unread: 1, waiting: 0, uncertain: 0, previews: [
    { conversation_key: `client:${client}`, name: 'Client', snippet: 'Checking\n\n*Agent Name*\n*Principal Agent*',
      subject: '', channel: 'email', sent_at: null, unread: true, reply_status: null },
  ] }, error: null });
  expect((await loadDashboardUnreadRadar(db, actor)).previews[0]?.snippet).toBe('Checking');
});
