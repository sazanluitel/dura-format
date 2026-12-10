/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { copyPdfjsAssets } from './scripts/copy-pdfjs-assets.mjs';

export default defineConfig({
  // Relative base so the built site works from any folder, file server or (later) Tauri.
  base: './',
  plugins: [
    {
      name: 'copy-pdfjs-assets',
      buildStart() {
        copyPdfjsAssets();
      },
    },
  ],
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
