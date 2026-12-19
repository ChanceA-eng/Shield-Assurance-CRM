import type { EmailDesign, EmailDocument, EmailRow } from '@crm/shared';
import type { EmailChange } from './account-security';

export interface AccountData {
  email: string;
  full_name: string;
  contact_phone: string;
  signature: string;
  role: 'owner' | 'admin' | 'agent' | null;
  active: boolean;
  email_verified: boolean;
  can_change_email: boolean;
  can_configure_sender?: boolean;
  email_change: EmailChange | null;
  signatureDocument?: EmailDocument;
  signatureRows?: EmailRow[];
  emailBrand?: EmailDesign;
}

export type LoadInitialAccount = () => Promise<AccountData>;
