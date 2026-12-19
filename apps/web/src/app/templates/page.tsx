import { redirect } from 'next/navigation';

export default function TemplatesPage(): JSX.Element {
  redirect('/outreach/campaigns?tab=studio');
}
