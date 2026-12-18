import { afterEach, expect, it, vi } from 'vitest';
import { saveCalendarAppointment } from './calendar-appointment-client';

afterEach(() => vi.unstubAllGlobals());

it('does not offer an override for CRM unavailable time', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ message: 'This agent is unavailable at that time.' }, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  const confirm = vi.fn().mockResolvedValue(true);
  await expect(saveCalendarAppointment('POST', { id: 'test' }, confirm)).rejects.toThrow('agent is unavailable');
  expect(confirm).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('surfaces a CRM conflict even after a Google warning is accepted', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ code: 'google_calendar_conflict' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ message: 'This agent is unavailable at that time.' }, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(saveCalendarAppointment('PATCH', { id: 'test' }, async () => true)).rejects.toThrow('agent is unavailable');
  expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toEqual({ id: 'test', confirm_google_conflict: true });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
