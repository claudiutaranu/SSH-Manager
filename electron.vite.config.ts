import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: { build: { outDir: 'out/main', lib: { entry: 'src/main/index.ts' } } },
  preload: {
    // A sandboxed preload script can only be CommonJS.
    build: { outDir: 'out/preload', lib: { entry: 'src/preload/index.ts', formats: ['cjs'], fileName: () => 'index.cjs' } },
  },
  renderer: { root: 'src/renderer', plugins: [react()], build: { outDir: 'out/renderer', assetsInlineLimit: 0 } },
});
