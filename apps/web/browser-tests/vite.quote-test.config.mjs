import { fileURLToPath } from 'node:url';

export default {
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [{
      find: '../../context/WorkspaceNavigationContext',
      replacement: fileURLToPath(new URL('./quote-navigation-fixture.ts', import.meta.url)),
    }],
  },
};
