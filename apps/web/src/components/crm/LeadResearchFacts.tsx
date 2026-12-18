'use client';

import { useEffect, useState } from 'react';
import type { LeadResearchFact } from '../../lib/lead-research-facts';
import { workspaceFetch } from '../../lib/workspace-fetch';
import InfoHint from '../ui/InfoHint';

export default function LeadResearchFacts({ leadId }: { leadId: string }): JSX.Element | null {
  const [facts, setFacts] = useState<LeadResearchFact[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setFacts([]); setError('');
    void workspaceFetch<{ facts: LeadResearchFact[] }>(`/api/leads/${encodeURIComponent(leadId)}/research-facts`)
      .then((result) => {
        if (!Array.isArray(result.facts)) throw new Error('Research findings could not be verified.');
        if (active) setFacts(result.facts);
      }).catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'Research findings could not be loaded.');
      });
    return () => { active = false; };
  }, [leadId]);
  if (error) return <p role="alert" className="text-xs text-cui-danger">{error}</p>;
  if (!facts.length) return null;
  return <section aria-label="Research findings" className="space-y-3">
    {facts.map((fact, index) => <div key={`${fact.label}:${index}`} className="rounded border border-cui-border/60">
      <div className="flex items-center justify-between gap-3 border-b border-cui-border/40 bg-cui-light px-3 py-2">
        <p className="min-w-0 text-sm font-semibold text-cui-muted">{fact.label}</p>
        <InfoHint label={`Source for ${fact.label}`}>
          <span className="block break-all">Source: {fact.source}</span>
          {fact.reportedOn ? <span className="mt-1 block">Source date / retrieved: {fact.reportedOn}</span> : null}
        </InfoHint>
      </div>
      <p className="whitespace-pre-wrap break-words p-3 text-sm text-cui-text">{fact.value}</p>
    </div>)}
  </section>;
}
