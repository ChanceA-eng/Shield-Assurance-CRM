const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sourceNames: Record<string, string> = {
  fmcsa_census: 'DOT registration', osm: 'OpenStreetMap', irs: 'IRS nonprofit records', dol_5500: 'Employee benefit filings',
};

export interface LeadResearchFact {
  label: string;
  value: string;
  source: string;
  reportedOn: string | null;
}

/** Read only facts backed by retained sources; questions and unmatched candidates are not facts. */
export function leadResearchFacts(profile: unknown): LeadResearchFact[] {
  if (!isRecord(profile)) throw new Error('Research findings could not be verified.');
  if (Array.isArray(profile.branches)) return [];
  if (profile.business === null && profile.job === null) return [];
  if (!isRecord(profile.business) || !Array.isArray(profile.business.observations)) {
    throw new Error('Research findings could not be verified.');
  }
  if (profile.job === null) return [];
  if (!isRecord(profile.job)) throw new Error('Research findings could not be verified.');
  if (profile.job.result === null) return [];
  const result = profile.job.result;
  if (!isRecord(result) || !Array.isArray(result.insights) || !Array.isArray(result.context)) {
    throw new Error('Research findings could not be verified.');
  }
  const observations = profile.business.observations.filter(isRecord);
  const facts: LeadResearchFact[] = [];
  for (const insight of result.insights) {
    if (!isRecord(insight) || insight.kind !== 'fact' || typeof insight.text !== 'string'
      || !insight.text.trim() || !Array.isArray(insight.sources) || !insight.sources.length) continue;
    const sources = insight.sources.map((ref: unknown) => observations.find((observation) =>
      typeof ref === 'string' && `${observation.source}:${observation.record_id}` === ref));
    if (sources.some((source: unknown) => !source)) continue;
    facts.push({ label: 'Reported research', value: insight.text.trim(),
      source: sources.map((source: Record<string, unknown> | undefined) =>
        sourceNames[String(source?.source)] ?? String(source?.source)).join(', '),
      reportedOn: typeof sources[0]?.source_as_of === 'string' ? sources[0].source_as_of : null });
  }
  for (const item of result.context) {
    if (!isRecord(item) || typeof item.label !== 'string' || !item.label.trim()
      || typeof item.value !== 'string' || !item.value.trim() || typeof item.url !== 'string') continue;
    let url: URL;
    try { url = new URL(item.url); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    facts.push({ label: item.label.trim(), value: item.value.trim(), source: url.href,
      reportedOn: typeof item.fetched_at === 'string' ? item.fetched_at : null });
  }
  return facts;
}
