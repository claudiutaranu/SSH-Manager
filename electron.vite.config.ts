import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

import packageJson from './package.json' with { type: 'json' };

const alias = { '@shared': resolve(import.meta.dirname, 'src/shared') };

export default defineConfig({
  main: { resolve: { alias }, build: { outDir: 'out/main', lib: { entry: 'src/main/index.ts' } } },
  preload: {
    resolve: { alias },
    // A sandboxed preload script can only be CommonJS.
    build: {
      outDir: 'out/preload',
      lib: { entry: 'src/preload/index.ts', formats: ['cjs'], fileName: () => 'index.cjs' },
    },
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias },
    plugins: [react()],
    define: { __APP_VERSION__: JSON.stringify(packageJson.version) },
    build: { outDir: 'out/renderer', assetsInlineLimit: 0 },
  },
});
