import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

const folder = (path: string): string => resolve(import.meta.dirname, path);

/** From fastest to slowest. The tests of the whole app have a configuration of their own. */
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('0.0.0') },
  resolve: {
    alias: {
      '@shared': folder('src/shared'),
      '@main': folder('src/main'),
      '@renderer': folder('src/renderer/src'),
      '@support': folder('test/support'),
    },
  },
  test: {
    // Opening a vault is slow on purpose, and slower on a busy computer.
    testTimeout: 20_000,
    projects: [
      { extends: true, test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: {
          name: 'interface',
          include: ['test/interface/**/*.test.tsx'],
          environment: 'jsdom',
          setupFiles: ['test/interface/support/setup.ts'],
        },
      },
      { extends: true, test: { name: 'integration', include: ['test/integration/**/*.test.ts'] } },
    ],
    coverage: { include: ['src/**'], reporter: ['text'] },
  },
});
