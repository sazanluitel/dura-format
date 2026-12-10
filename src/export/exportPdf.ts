import type { PDFImage, PDFPage } from 'pdf-lib';
import { S } from '../state';
import { imageDrawParams, normalizePageRotation } from '../geometry';
import { itemSize } from '../items/items';
import { fontSpec, textPng } from '../annotate/text';
import { paintInk } from '../annotate/ink';

/** Places an image given its box on the displayed page; handles rotated pages and rotated items. */
function put(
  degrees: typeof import('pdf-lib').degrees,
  page: PDFPage,
  img: PDFImage,
  X: number,
  Y: number,
  w: number,
  h: number,
  r: number,
): void {
  const R = normalizePageRotation(page.getRotation().angle);
  const p = imageDrawParams(R, page.getCropBox(), X, Y, w, h, r);
  page.drawImage(img, { x: p.x, y: p.y, width: p.width, height: p.height, rotate: degrees(p.rotate) });
}

/** Makes sure every font used by text items is loaded before text is drawn to a canvas. */
async function loadTextFonts(): Promise<void> {
  const loads = S.items.flatMap((it) =>
    it.kind === 'text' && it.text.trim() ? [document.fonts.load(fontSpec(it, 16), it.text)] : [],
  );
  await Promise.allSettled(loads);
  await document.fonts.ready;
}

export const signedFileName = (name: string): string => `${name.replace(/\.pdf$/i, '')}-signed.pdf`;

/**
 * Builds the saved PDF: applies page order, deletions and rotations, then draws images, text (as 4x images)
 * and each page's ink layer (3x). The original bytes are not modified.
 */
export async function buildSignedPdf(): Promise<Uint8Array> {
  if (!S.bytes) throw new Error('No PDF is open');
  // pdf-lib is only needed when saving, so it is loaded on demand to keep start-up light.
  const { PDFDocument, degrees } = await import('pdf-lib');
  await loadTextFonts();
  const doc = await PDFDocument.load(S.bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const embedded: Record<string, PDFImage> = {};
  const keep = new Set(S.pord);

  for (let k = pages.length - 1; k >= 0; k--) doc.removePage(k);
  for (const p of S.pord) {
    const pg = pages[p];
    if (!pg) throw new Error(`Page ${p + 1} is missing from the source PDF`);
    doc.addPage(pg);
    pg.setRotation(degrees(normalizePageRotation(pg.getRotation().angle + (S.prot[p] ?? 0))));
  }

  for (const it of S.items) {
    const page = pages[it.p];
    if (!keep.has(it.p) || !page) continue;
    if (it.kind === 'text') {
      if (!it.text.trim()) continue;
      put(degrees, page, await doc.embedPng(textPng(it)), it.x, it.y, it.w ?? 0, it.h ?? 0, it.r);
    } else {
      const a = S.a[it.t];
      if (!a?.out) continue;
      embedded[it.t] ??= await doc.embedPng(a.out);
      const { w, h } = itemSize(it);
      put(degrees, page, embedded[it.t]!, it.x, it.y, w, h, it.r);
    }
  }

  for (const p of S.pord) {
    const page = pages[p];
    const pd = S.pages[p];
    if (!page || !pd || !S.strokes.some((s) => s.p === p)) continue;
    const k = 3;
    const c = document.createElement('canvas');
    c.width = Math.ceil(pd.w * k);
    c.height = Math.ceil(pd.h * k);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available');
    paintInk(ctx, p, k);
    put(degrees, page, await doc.embedPng(c.toDataURL('image/png')), 0, 0, pd.w, pd.h, 0);
  }

  return doc.save();
}
