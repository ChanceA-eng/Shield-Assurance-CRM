export const AGENCY_INFORMATION_FIELDS = [
  ['address', 'Address', 500], ['email', 'Email', 254], ['naic', 'NAIC code', 100],
  ['ein', 'EIN', 100], ['license', 'License', 200], ['phone', 'Phone', 50],
  ['alternate_phone', 'Alternate phone', 50], ['websites', 'Websites (one HTTPS address per line)', 2000],
] as const;
export type AgencyInformation = Record<typeof AGENCY_INFORMATION_FIELDS[number][0], string>;
export const EMPTY_AGENCY_INFORMATION: AgencyInformation = {
  address: '', email: '', naic: '', ein: '', license: '', phone: '', alternate_phone: '', websites: '',
};
