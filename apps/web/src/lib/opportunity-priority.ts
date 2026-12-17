export interface OpportunityPriority {
  category: 'renewal_due' | 'recorded_exposure' | 'coverage_review' | 'discovery';
  reason: string;
  renewal_date: string | null;
}

export function opportunityReviewPriority(hasAssets: boolean, hasResearch: boolean, hasSpecificReview: boolean): OpportunityPriority {
  if (hasAssets || hasResearch) return { category: 'recorded_exposure',
    reason: hasAssets ? 'Recorded assets to review' : 'Recent business exposure to review', renewal_date: null };
  if (hasSpecificReview) return { category: 'coverage_review', reason: 'Coverage review', renewal_date: null };
  return { category: 'discovery', reason: 'Needs discovery', renewal_date: null };
}

export function opportunityPriority(today: string, renewalDates: string[], hasExposure: boolean, hasSpecificReview: boolean): OpportunityPriority {
  const validDates = renewalDates.filter((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  })
    .map((date) => ({ date, days: (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000 }))
    .filter((entry) => Number.isInteger(entry.days) && entry.days >= 0 && entry.days <= 90)
    .sort((a, b) => a.days - b.days);
  if (validDates.length) {
    const next = validDates[0];
    return { category: 'renewal_due', reason: `Renewal in ${next.days} ${next.days === 1 ? 'day' : 'days'}`, renewal_date: next.date };
  }
  return opportunityReviewPriority(hasExposure, false, hasSpecificReview);
}

export function compareOpportunityPriority(a: OpportunityPriority, b: OpportunityPriority): number {
  const order: Record<OpportunityPriority['category'], number> = {
    renewal_due: 0, recorded_exposure: 1, coverage_review: 2, discovery: 3,
  };
  return order[a.category] - order[b.category] || (a.renewal_date ?? '').localeCompare(b.renewal_date ?? '');
}
