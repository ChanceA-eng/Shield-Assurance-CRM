'use client';

import SalesTemplateSettings from './SalesTemplateSettings';

export default function ContentStudio({ showChooser = false }: { showChooser?: boolean }): JSX.Element {
  return <SalesTemplateSettings showChooser={showChooser} />;
}
