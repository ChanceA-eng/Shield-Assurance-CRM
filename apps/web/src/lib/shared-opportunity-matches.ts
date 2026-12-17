import type { LeadOpportunity, LeadOpportunityAsset, OpportunityLead } from './lead-opportunities';
import type { RetentionAsset, RetentionOpportunity } from './retention-opportunities';
import { isRecord } from './workspace-validation';

export interface SharedOpportunityMatch {
  leadId: string;
  accountId: string;
  leadType: 'requested_coverage' | 'personal_auto' | 'property' | 'commercial_auto' | 'equipment' | 'workers_comp';
  accountType: 'home_auto' | 'auto_home' | 'personal_umbrella' | 'commercial_auto' | 'commercial_property'
    | 'commercial_liability' | 'commercial_umbrella' | 'inland_marine' | 'bop_workers_comp';
  leadEvidence: string;
  accountEvidence: string;
}

export function sharedOpportunityMatches(
  leads: OpportunityLead[],
  leadOpportunities: LeadOpportunity[],
  leadAssets: LeadOpportunityAsset[],
  accountOpportunities: RetentionOpportunity[],
  accountAssets: RetentionAsset[],
): SharedOpportunityMatch[] {
  const accountByLead = new Map(leads.map((lead) => [lead.id, lead.account_id]));
  const leadsById = new Map(leads.map((lead) => [lead.id, lead]));
  const accounts = new Map(accountOpportunities.map((account) => [account.account_id, account]));
  const matches: SharedOpportunityMatch[] = [];
  const types = [
    { leadType: 'personal_auto', accountType: 'home_auto', assetType: 'vehicle' },
    { leadType: 'property', accountType: 'auto_home', assetType: 'property' },
    { leadType: 'commercial_auto', accountType: 'commercial_auto', assetType: 'vehicle' },
    { leadType: 'equipment', accountType: 'inland_marine', assetType: 'equipment' },
    { leadType: 'workers_comp', accountType: 'bop_workers_comp', assetType: null },
  ] as const;
  for (const lead of leadOpportunities) {
    const accountId = accountByLead.get(lead.lead_id);
    const account = accountId ? accounts.get(accountId) : undefined;
    if (!account || !accountId) continue;
    const record = leadsById.get(lead.lead_id);
    const payload = isRecord(record?.form_payload) ? record.form_payload : {};
    const intake = isRecord(payload.agent_intake) ? payload.agent_intake : {};
    const answers = isRecord(intake.answers) ? intake.answers : {};
    const requested = Array.isArray(answers.coverages) ? answers.coverages : [];
    const requestedTypes: Record<string, SharedOpportunityMatch['accountType']> = intake.kind === 'personal'
      ? { auto: 'home_auto', home: 'auto_home', renters: 'auto_home', condo: 'auto_home', umbrella: 'personal_umbrella' }
      : intake.kind === 'commercial'
        ? { wc: 'bop_workers_comp', property: 'commercial_property', gl: 'commercial_liability',
          commercial_auto: 'commercial_auto', inland_marine: 'inland_marine', umbrella: 'commercial_umbrella' }
        : {};
    const requestedType = requested.length === 1 && typeof requested[0] === 'string'
      && Object.prototype.hasOwnProperty.call(requestedTypes, requested[0]) ? requestedTypes[requested[0]] : undefined;
    const requestedLead = lead.suggestions.find((suggestion) => suggestion.type === 'requested_coverage');
    const requestedAccount = account.suggestions.find((suggestion) => suggestion.type === requestedType);
    if (requestedType && requestedLead && requestedAccount) {
      matches.push({ leadId: lead.lead_id, accountId, leadType: 'requested_coverage', accountType: requestedType,
        leadEvidence: requestedLead.evidence_key, accountEvidence: requestedAccount.evidence_key });
    }
    for (const type of types) {
      const leadSuggestion = lead.suggestions.find((suggestion) => suggestion.type === type.leadType);
      const accountSuggestion = account.suggestions.find((suggestion) => suggestion.type === type.accountType);
      if (!leadSuggestion || !accountSuggestion) continue;
      if (type.assetType) {
        const leadItems = leadAssets.filter((asset) => asset.lead_id === lead.lead_id && asset.asset_type === type.assetType);
        const accountItems = accountAssets.filter((asset) => asset.client_id === accountId && asset.asset_type === type.assetType);
        if (!leadItems.length || !accountItems.length || leadItems.some((asset) => !asset.id)
          || accountItems.some((asset) => !asset.id)) continue;
        if (type.leadType === 'property' && accountItems.some((asset) => !isRecord(asset.details)
          || asset.details.use !== 'Primary home')) continue;
        const leadIds = [...new Set(leadItems.map((asset) => asset.id))].sort();
        const accountIds = [...new Set(accountItems.map((asset) => asset.id))].sort();
        if (leadIds.length !== accountIds.length || leadIds.some((id, index) => id !== accountIds[index])) continue;
      }
      matches.push({ leadId: lead.lead_id, accountId, leadType: type.leadType, accountType: type.accountType,
        leadEvidence: leadSuggestion.evidence_key, accountEvidence: accountSuggestion.evidence_key });
    }
  }
  return matches;
}
