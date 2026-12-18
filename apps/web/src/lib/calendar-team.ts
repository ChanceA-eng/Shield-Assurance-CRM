export interface CalendarAgent {
  user_id: string;
  name: string;
  avatar_url: string | null;
  avatar_kind?: 'preset' | 'upload' | null;
  avatar_value?: string | null;
  color: string;
  active: boolean;
}

export interface CalendarTeam {
  current_user_id: string;
  agents: CalendarAgent[];
}

export interface CalendarChange {
  id: number;
  actor_name: string;
  note: string;
  action: string;
  created_at: string;
}

export interface UnavailableBlock {
  id: string; start_local: string; end_local: string;
  time_zone: import('./agency-time').AgencyTimeZone; weekly: boolean; repeat_until: string | null;
}

export interface CalendarAvailability {
  blocks: UnavailableBlock[];
  intervals: Array<{ id: string; user_id: string; start: string; end: string; source: 'google' | 'crm' }>;
  errors: Array<{ user_id: string; message: string }>;
}

export function calendarInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

export function calendarTextColor(color: string): string {
  const channels = [1, 3, 5].map((offset) => {
    const channel = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722 > 0.179 ? '#0f172a' : '#ffffff';
}
