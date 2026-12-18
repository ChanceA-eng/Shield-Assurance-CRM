import { fileURLToPath } from 'node:url';

export default {
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [
      { find: 'next/link', replacement: fileURLToPath(new URL('./dashboard-radar-link-fixture.tsx', import.meta.url)) },
      { find: 'next/navigation', replacement: fileURLToPath(new URL('./policy-next-navigation-fixture.ts', import.meta.url)) },
      { find: 'next/dynamic', replacement: fileURLToPath(new URL('./dashboard-radar-dynamic-fixture.tsx', import.meta.url)) },
    ],
  },
};
