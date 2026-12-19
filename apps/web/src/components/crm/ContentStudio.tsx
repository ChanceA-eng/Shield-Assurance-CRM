'use client';

import SalesTemplateSettings from './SalesTemplateSettings';
import type { SalesTemplate } from '@crm/shared';

export default function ContentStudio({ showChooser = false, onUse }: {
  showChooser?: boolean; onUse?: (template: SalesTemplate) => void;
}): JSX.Element {
  return <SalesTemplateSettings showChooser={showChooser} onUse={onUse} />;
}
