/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { copyPdfjsAssets } from './scripts/copy-pdfjs-assets.mjs';

export default defineConfig({
  // Relative base so the built site works from any folder, file server or (later) Tauri.
  base: './',
  // The e2e test server uses its own cache so it cannot disturb (or be disturbed by) a running `npm start`.
  cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
  plugins: [
    {
      name: 'copy-pdfjs-assets',
      buildStart() {
        copyPdfjsAssets();
      },
    },
  ],
  // Pre-bundle up front; otherwise the dev server reloads the page the first time a PDF is opened or saved.
  optimizeDeps: {
    include: ['pdfjs-dist', 'pdf-lib'],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
