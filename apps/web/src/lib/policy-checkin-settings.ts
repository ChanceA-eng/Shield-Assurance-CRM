import { isRecord } from './workspace-validation';

export interface PolicyCheckinSetting {
  id: string;
  days_before: number | 'midterm';
  purpose: string;
}

export interface PolicyCheckinSettings {
  enabled: boolean;
  personal: PolicyCheckinSetting[];
  commercial: PolicyCheckinSetting[];
}

const PERSONAL_IDS = ['personal-90', 'personal-45', 'personal-20', 'personal-10'];
const COMMERCIAL_IDS = ['commercial-midterm', 'commercial-120', 'commercial-90', 'commercial-60', 'commercial-30'];

export function validatePolicyCheckinSettings(value: unknown): PolicyCheckinSettings {
  if (!isRecord(value) || typeof value.enabled !== 'boolean'
    || Object.keys(value).some((key) => !['enabled', 'personal', 'commercial'].includes(key))) {
    throw new Error('Choose valid policy check-in settings.');
  }
  const schedule = (input: unknown, ids: string[]): PolicyCheckinSetting[] => {
    if (!Array.isArray(input) || input.length !== ids.length) throw new Error('Complete every check-in checkpoint.');
    const seen = new Set<number>();
    return input.map((item, index): PolicyCheckinSetting => {
      if (!isRecord(item) || Object.keys(item).some((key) => !['id', 'days_before', 'purpose'].includes(key))
        || item.id !== ids[index] || typeof item.purpose !== 'string'
        || !item.purpose.trim() || item.purpose.trim().length > 240) {
        throw new Error('Enter a purpose for every check-in checkpoint.');
      }
      const days = item.days_before;
      if (item.id === 'commercial-midterm') {
        if (days !== 'midterm') throw new Error('The commercial midterm must use the policy midpoint.');
      } else {
        if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 365 || seen.has(days)) {
          throw new Error('Choose distinct checkpoint days between 1 and 365.');
        }
        seen.add(days);
      }
      return { id: item.id, days_before: days, purpose: item.purpose.trim() };
    });
  };
  return { enabled: value.enabled, personal: schedule(value.personal, PERSONAL_IDS), commercial: schedule(value.commercial, COMMERCIAL_IDS) };
}
