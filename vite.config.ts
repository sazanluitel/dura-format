/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { copyPdfjsAssets } from './scripts/copy-pdfjs-assets.mjs';
import { serviceWorker } from './scripts/pwa/plugin.mjs';
import { SECURITY_HEADERS } from './scripts/pwa/headers.mjs';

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
    serviceWorker(),
  ],
  // Pre-bundle up front; otherwise the dev server reloads the page the first time a PDF is opened or saved.
  optimizeDeps: {
    // qpdf is imported only inside a worker, which the dev server's start-up scan does not follow; found later,
    // it is bundled then and the page reloads mid-use (on CI, where nothing is cached, mid-test).
    include: ['pdfjs-dist', 'pdf-lib', '@neslinesli93/qpdf-wasm'],
  },
  // ES module workers can load the image codecs on demand (code splitting).
  worker: { format: 'es' },
  server: {
    // Rust builds write thousands of files there; watching them would slow the dev server down.
    watch: { ignored: ['**/src-tauri/**'] },
  },
  // The production preview serves the same security headers as the real server (docs/DEPLOY.md).
  preview: {
    headers: SECURITY_HEADERS,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    // The desktop app's screenshot editor is its own small page, so it opens fast.
    rolldownOptions: {
      input: { main: 'index.html', screenshot: 'screenshot.html' },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
