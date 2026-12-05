import { fileURLToPath } from 'node:url';

export default {
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [
      { find: '../../context/WorkspaceNavigationContext', replacement: fileURLToPath(new URL('./quote-navigation-fixture.ts', import.meta.url)) },
      { find: '../../context/StaffWorkspaceContext', replacement: fileURLToPath(new URL('./policy-staff-fixture.ts', import.meta.url)) },
      { find: 'next/navigation', replacement: fileURLToPath(new URL('./policy-next-navigation-fixture.ts', import.meta.url)) },
      { find: 'next/link', replacement: fileURLToPath(new URL('./policy-next-link-fixture.tsx', import.meta.url)) },
    ],
  },
};
