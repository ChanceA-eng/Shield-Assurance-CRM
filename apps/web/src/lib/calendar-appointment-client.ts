export async function saveCalendarAppointment<T>(
  method: 'POST' | 'PATCH', body: Record<string, unknown>, confirmConflict: () => Promise<boolean>,
): Promise<T> {
  async function send(confirmed: boolean): Promise<{ response: Response; payload: T & { code?: string; message?: string } }> {
    const response = await fetch('/api/events', { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(confirmed ? { ...body, confirm_google_conflict: true } : body) });
    const payload: T & { code?: string; message?: string } = await response.json();
    return { response, payload };
  }
  let result = await send(false);
  if (result.response.status === 409 && result.payload.code === 'google_calendar_conflict') {
    if (!await confirmConflict()) throw new Error('Appointment not saved. Choose another time.');
    result = await send(true);
  }
  if (!result.response.ok) throw new Error(result.payload.message || `Request failed (${result.response.status}).`);
  return result.payload;
}
