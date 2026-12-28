import { mergeConfig } from 'vitest/config';

import base from './vitest.config.js';

/** Starts the built app itself, so run "npm run build" first. */
export default mergeConfig(
  { resolve: base.resolve },
  {
    test: {
      include: ['test/e2e/**/*.test.ts'],
      // Every test opens a window, and two of them would fight for the keyboard.
      fileParallelism: false,
      testTimeout: 90_000,
      hookTimeout: 90_000,
    },
  },
);
