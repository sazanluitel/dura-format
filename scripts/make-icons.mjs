// Draws the app icons from one SVG (the pen logo shown in the sidebar). Output is committed; run again
// only when the logo changes: node scripts/make-icons.mjs
// Uses the Playwright browser that the e2e tests already install, so no image library is needed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { buildIco } from './ico.mjs';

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

/**
 * Icon Explorer shows for PDF files opened by Dura Format: a page with a folded corner and the usual red
 * "PDF" label, so files still read as PDFs, with the pen mark to show which app opens them. Drawn on a
 * 32-unit grid; the label text and pen are left out where they would only be blur.
 */
function pdfFileSvg(size) {
  const unit = size / 32;
  const line = Math.max(1, Math.round(size / 64)) / unit;
  const half = line / 2;
  const showPen = size >= 32;
  const showText = size >= 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" shape-rendering="geometricPrecision">
  <path d="M${5 + half} ${1 + half}H${20}L${27 - half} ${8}V${31 - half}H${5 + half}Z" fill="#fff" stroke="#6b7280" stroke-width="${line}" stroke-linejoin="round"/>
  <path d="M20 ${1 + half}V8H${27 - half}" fill="#e5e7eb" stroke="#6b7280" stroke-width="${line}" stroke-linejoin="round"/>
  ${
    showPen
      ? `<g transform="translate(9.5 4.5) scale(0.42)" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 20h6"/></g>`
      : ''
  }
  <rect x="2" y="${showPen ? 17 : 15}" width="22" height="${showPen ? 10 : 12}" rx="1.5" fill="#dc2626"/>
  ${
    showText
      ? `<text x="13" y="${showPen ? 24.9 : 23.8}" text-anchor="middle" fill="#fff" font-family="Segoe UI, Arial, sans-serif"
     font-weight="700" font-size="${showPen ? 7.6 : 8.6}" letter-spacing="0.2">PDF</text>`
      : ''
  }
</svg>`;
}

const PDF_FILE_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 256];

const outputs = [
  ['public/icons/icon-192.png', 192, svg({ pad: 0.04 })],
  ['public/icons/icon-512.png', 512, svg({ pad: 0.04 })],
  ['public/icons/icon-maskable-512.png', 512, svg({ full: true })],
  ['public/icons/apple-touch-icon.png', 180, svg({ full: true })],
  // Source for `tauri icon`, which makes every desktop size (.ico, .icns, Linux PNGs) from it.
  ['src-tauri/app-icon.png', 1024, svg({ pad: 0.06 })],
];

/** The Windows installer wants BMP pictures: a side panel on the Welcome/Finish pages, a header on the others. */
const logo = (px) =>
  `<div style="width:${px}px;height:${px}px">${svg({ pad: 0 }).replace('<svg ', `<svg width="${px}" height="${px}" `)}</div>`;
const installerImages = [
  [
    'src-tauri/installer/sidebar.bmp',
    164,
    314,
    `<div style="width:164px;height:314px;background:${INK};color:#fff;font-family:Segoe UI,Arial,sans-serif;
       display:flex;flex-direction:column;align-items:center;padding-top:56px;box-sizing:border-box">
       ${logo(64)}<div style="margin-top:18px;font-size:19px;font-weight:600">Dura Format</div>
       <div style="margin-top:6px;font-size:11px;opacity:.75;text-align:center;line-height:1.4">Sign, stamp and<br>annotate PDFs</div></div>`,
  ],
  [
    'src-tauri/installer/header.bmp',
    150,
    57,
    `<div style="width:150px;height:57px;background:#fff;display:flex;align-items:center;justify-content:flex-end;
       padding-right:12px;box-sizing:border-box">${logo(36)}</div>`,
  ],
];

/** Pixels of a PNG as RGB rows, decoded by the browser so no image library is needed. */
async function pngToRgb(page, png, width, height) {
  const data = await page.evaluate(
    async ([b64, w, h]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(0, 0, w, h).data);
    },
    [png.toString('base64'), width, height],
  );
  return Uint8Array.from(data);
}

/** A 24-bit Windows bitmap (rows bottom-up, BGR, each row padded to 4 bytes). */
function bmp(width, height, rgba) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + row * height;
  const out = Buffer.alloc(size);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(size, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) {
    const dst = 54 + (height - 1 - y) * row;
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      out[dst + x * 3] = rgba[src + 2];
      out[dst + x * 3 + 1] = rgba[src + 1];
      out[dst + x * 3 + 2] = rgba[src];
    }
  }
  return out;
}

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
  for (const [file, width, height, html] of installerImages) {
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>html,body{margin:0}</style>${html}`);
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ clip: { x: 0, y: 0, width, height } });
    const rgb = await pngToRgb(page, png, width, height);
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), bmp(width, height, rgb));
    console.log(`${file} (${width}x${height})`);
  }
  const pdfImages = [];
  for (const size of PDF_FILE_SIZES) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block}</style>${pdfFileSvg(size)}`,
    );
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    pdfImages.push({ size, png });
  }
  writeFileSync(join(root, 'src-tauri/icons/pdf-file.ico'), buildIco(pdfImages));
  console.log(`src-tauri/icons/pdf-file.ico (${PDF_FILE_SIZES.join(', ')}px)`);
} finally {
  await browser.close();
}
writeFileSync(join(root, 'public/icons/icon.svg'), svg({ pad: 0.04 }));
