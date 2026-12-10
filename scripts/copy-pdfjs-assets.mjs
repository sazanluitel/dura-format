// Copies pdf.js runtime data (CMaps, standard fonts, wasm decoders, ICC profiles) into
// public/pdfjs so the app renders every PDF offline instead of fetching them from a CDN.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

export function copyPdfjsAssets() {
  const src = join(root, 'node_modules', 'pdfjs-dist');
  const dest = join(root, 'public', 'pdfjs');
  const version = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8')).version;
  const stamp = join(dest, '.version');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === version) return;
  mkdirSync(dest, { recursive: true });
  for (const d of DIRS) cpSync(join(src, d), join(dest, d), { recursive: true });
  writeFileSync(stamp, version);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) copyPdfjsAssets();
