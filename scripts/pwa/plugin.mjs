import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheVersion, precacheFiles, renderServiceWorker } from './precache.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/**
 * Writes dist/sw.js after a production build, listing every built file so the app works offline.
 * @returns {import('vite').Plugin}
 */
export function serviceWorker() {
  let outDir = 'dist';
  return {
    name: 'dura-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = precacheFiles(walk(outDir).map((f) => relative(outDir, f)));
      if (!files.includes('index.html')) throw new Error('The build has no index.html to cache');
      const version = cacheVersion(files, (f) => readFileSync(join(outDir, f)));
      const template = readFileSync(join(here, 'sw-template.js'), 'utf8');
      writeFileSync(join(outDir, 'sw.js'), renderServiceWorker(template, version, files));
    },
  };
}
