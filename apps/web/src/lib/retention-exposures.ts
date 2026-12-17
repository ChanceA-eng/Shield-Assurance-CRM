import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { isRecord } from './workspace-validation';
import { databaseError } from './workspace-api';
import type { RetentionExposure } from './retention-opportunities';
import { isRenewalCalendarDate } from './renewal-review';
import { arizonaDateTimeInput } from './arizona-time';

type Link = { business_id: string; client_id: string };
type Observation = { id: string; business_id: string; provider: string; record_id: string; fetched_at: string; observation: unknown };

export async function retentionExposures(db: SupabaseClient, accountIds: string[], allowed: boolean, now: Date):
Promise<{ exposures: RetentionExposure[]; warning: string | null }> {
  if (!allowed || !accountIds.length) return { exposures: [], warning: null };
  const unavailable = { exposures: [], warning: 'Business exposure sources are unavailable; cyber and professional coverage suggestions cannot be evaluated.' };
  const sources = await db.from('business_research_sources').select('provider').eq('retained_rights', true).returns<Array<{ provider: string }>>();
  if (sources.error?.code === 'PGRST205' || sources.error?.code === '42P01') return unavailable;
  if (sources.error) throw databaseError(sources.error);
  const allowedSources = new Set(sources.data.map((source) => source.provider));
  const links: Link[] = [];
  for (let start = 0; start < accountIds.length; start += 100) {
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('business_research_links').select('business_id,client_id')
        .in('client_id', accountIds.slice(start, start + 100)).order('business_id').range(offset, offset + 499).returns<Link[]>();
      if (result.error) throw databaseError(result.error);
      links.push(...result.data);
      if (result.data.length < 500) break;
    }
  }
  const businessIds = [...new Set(links.map((link) => link.business_id))];
  const observations: Observation[] = [];
  for (let start = 0; start < businessIds.length; start += 100) {
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('business_research_observations').select('id,business_id,provider,record_id,fetched_at,observation')
        .in('business_id', businessIds.slice(start, start + 100))
        .order('fetched_at', { ascending: false }).order('id').range(offset, offset + 499).returns<Observation[]>();
      if (result.error) throw databaseError(result.error);
      observations.push(...result.data);
      if (result.data.length < 500) break;
    }
  }
  const clients = new Map<string, Set<string>>();
  for (const link of links) {
    const accounts = clients.get(link.business_id) ?? new Set<string>();
    accounts.add(link.client_id);
    clients.set(link.business_id, accounts);
  }
  const latest = new Map<string, Observation>();
  for (const item of observations) {
    if (!allowedSources.has(item.provider)) continue;
    const key = `${item.business_id}:${item.provider}:${item.record_id}`;
    const previous = latest.get(key);
    if (!previous || item.fetched_at > previous.fetched_at) latest.set(key, item);
  }
  const exposures: RetentionExposure[] = [];
  const industries = new Map<string, Array<{ value: string; exposure: RetentionExposure }>>();
  for (const item of latest.values()) {
    const clientIds = clients.get(item.business_id);
    const observation = item.observation;
    if (!clientIds || !isRecord(observation) || !isRecord(observation.values) || !isRenewalCalendarDate(observation.source_as_of)) continue;
    const sourceAsOf = observation.source_as_of;
    const age = Date.parse(`${arizonaDateTimeInput(now).slice(0, 10)}T00:00:00Z`) - Date.parse(`${sourceAsOf}T00:00:00Z`);
    if (!Number.isFinite(age) || age < 0 || age > 90 * 86400000) continue;
    const values = observation.values;
    const evidence = (clientId: string, kind: RetentionExposure['kind'], value: string): RetentionExposure =>
      ({ client_id: clientId, kind, source: item.provider, source_as_of: sourceAsOf, evidence_key: createHash('sha256')
        .update(JSON.stringify([item.business_id, item.provider, item.record_id, sourceAsOf, kind, value])).digest('hex') });
    for (const clientId of clientIds) {
      if (typeof values.website === 'string' && /^https?:\/\//i.test(values.website)) exposures.push(evidence(clientId, 'cyber', values.website));
      if (values.classification === 'reported' && typeof values.naics === 'string' && /^\d{2,6}$/.test(values.naics)) {
        const entries = industries.get(clientId) ?? [];
        entries.push({ value: values.naics, exposure: evidence(clientId, 'professional_liability', values.naics) });
        industries.set(clientId, entries);
      }
    }
  }
  for (const entries of industries.values()) {
    if (new Set(entries.map((item) => item.value)).size === 1 && entries[0].value.startsWith('54')) {
      exposures.push(...entries.map((item) => item.exposure));
    }
  }
  return { exposures, warning: null };
}
