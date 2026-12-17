export function summarizeRecordedLeadPremiums(leads: ReadonlyArray<{ estimated_premium?: number | string | null }>): {
  total: number | null; missing: number;
} {
  let totalCents = 0;
  let missing = 0;
  let outOfRange = false;
  for (const lead of leads) {
    const raw = lead.estimated_premium;
    const amount = typeof raw === 'number' ? raw
      : typeof raw === 'string' && raw.trim() ? Number(raw.replace(/[$,]/g, '')) : NaN;
    // The existing lead workflow also stores zero when no estimate was entered.
    if (!Number.isFinite(amount) || amount <= 0) missing += 1;
    else {
      const cents = Math.round(amount * 100);
      // Allow floating-point noise, but do not silently round fractional cents.
      if (!Number.isSafeInteger(cents) || cents < 1 || Math.abs(amount * 100 - cents) > 0.000001
        || !Number.isSafeInteger(totalCents + cents)) outOfRange = true;
      else totalCents += cents;
    }
  }
  return { total: missing || outOfRange ? null : totalCents / 100, missing };
}
