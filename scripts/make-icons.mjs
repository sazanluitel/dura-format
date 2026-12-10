// Draws the app icons from one SVG (the pen logo shown in the sidebar). Output is committed; run again
// only when the logo changes: node scripts/make-icons.mjs
// Uses the Playwright browser that the e2e tests already install, so no image library is needed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const INK = '#111827';

/**
 * `pad` is the share of the icon left empty around the dark square: maskable icons need the logo inside
 * the centre 80% because launchers crop them to circles or squircles.
 */
function svg({ pad = 0, radius = 0.22, full = false } = {}) {
  const s = 1 - 2 * pad;
  const r = full ? 0 : radius * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">
  <rect x="${full ? 0 : pad}" y="${full ? 0 : pad}" width="${full ? 1 : s}" height="${full ? 1 : s}" rx="${r}" fill="${INK}"/>
  <g transform="translate(${0.5 - 0.3 * (full ? 0.8 : s)} ${0.5 - 0.3 * (full ? 0.8 : s)}) scale(${(0.6 * (full ? 0.8 : s)) / 24})"
     fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 20h6"/>
  </g>
</svg>`;
}

const outputs = [
  ['public/icons/icon-192.png', 192, svg({ pad: 0.04 })],
  ['public/icons/icon-512.png', 512, svg({ pad: 0.04 })],
  ['public/icons/icon-maskable-512.png', 512, svg({ full: true })],
  ['public/icons/apple-touch-icon.png', 180, svg({ full: true })],
  // Source for `tauri icon`, which makes every desktop size (.ico, .icns, Linux PNGs) from it.
  ['src-tauri/app-icon.png', 1024, svg({ pad: 0.06 })],
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [file, size, markup] of outputs) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`,
    );
    const png = await page.screenshot({
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), png);
    console.log(`${file} (${size}px)`);
  }
} finally {
  await browser.close();
}
writeFileSync(join(root, 'public/icons/icon.svg'), svg({ pad: 0.04 }));
