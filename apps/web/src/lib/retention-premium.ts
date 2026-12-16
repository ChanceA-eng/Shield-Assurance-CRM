import type { CenterRenewal } from './retention-center';

export function summarizePremiums(renewals: CenterRenewal[]): { current: number | null; renewal: number | null; change: number | null; partial: boolean } {
  const premiums = renewals.map((entry) => {
    const raw = entry.policy.premium;
    if (raw === null || raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  });
  const comparisons = renewals.map((entry) => entry.comparison);
  const current = premiums.every((value) => value !== null) ? premiums.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
  const complete = comparisons.every((value) => value !== null);
  const renewal = complete ? comparisons.reduce((sum, value) => sum + (value?.renewal ?? 0), 0) : null;
  const change = complete ? comparisons.reduce((sum, value) => sum + (value?.change ?? 0), 0) : null;
  return { current, renewal, change, partial: comparisons.some((value) => value !== null) && !complete };
}
