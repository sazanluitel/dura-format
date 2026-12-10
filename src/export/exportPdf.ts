import type { PDFImage, PDFPage } from 'pdf-lib';
import { S } from '../state';
import { imageDrawParams, normalizePageRotation } from '../geometry';
import { itemSize } from '../items/items';
import { fontSpec, textPng } from '../annotate/text';
import { paintInk } from '../annotate/ink';
import { pageRef, sourceList, type Source } from '../document/sources';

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

/** Checks a page list before building: not empty, no repeats, and every page part of the open document. */
function checkOrder(order: readonly number[]): void {
  if (!order.length) throw new Error('There are no pages to save');
  if (new Set(order).size !== order.length) throw new Error('A page is listed more than once');
  for (const p of order) {
    if (!Number.isInteger(p) || !pageRef(p))
      throw new Error(`Page ${p + 1} is not part of the open document`);
  }
}

/**
 * Builds a PDF of the given pages, in the given order (default: every displayed page): applies rotations,
 * then draws images, text (as 4x images) and each page's ink layer (3x). The original bytes are not modified.
 *
 * The first opened file is the base, so its metadata, outline and form fields are kept; pages of other
 * files are copied in. Pages of the base that are not listed are dropped.
 */
export async function buildPdf(order: readonly number[] = S.pord): Promise<Uint8Array> {
  const base = sourceList()[0];
  if (!base) throw new Error('No PDF is open');
  checkOrder(order);
  // pdf-lib is only needed when saving, so it is loaded on demand to keep start-up light.
  const { PDFDocument, degrees } = await import('pdf-lib');
  await loadTextFonts();
  const doc = await PDFDocument.load(base.bytes, { ignoreEncryption: true });
  const basePages = doc.getPages();
  const pageFor = new Map<number, PDFPage>();
  const fromOthers = new Map<Source, number[]>();
  for (const p of order) {
    const ref = pageRef(p)!;
    if (ref.source === base) {
      const pg = basePages[ref.index];
      if (!pg) throw new Error(`Page ${ref.index + 1} is missing from ${base.name}`);
      pageFor.set(p, pg);
    } else {
      fromOthers.set(ref.source, [...(fromOthers.get(ref.source) ?? []), p]);
    }
  }
  // One copy per file, so resources shared between its pages (fonts, images) are copied only once.
  for (const [src, keys] of fromOthers) {
    const other = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
    const copied = await doc.copyPages(
      other,
      keys.map((p) => pageRef(p)!.index),
    );
    keys.forEach((p, k) => pageFor.set(p, copied[k]!));
  }

  for (let k = basePages.length - 1; k >= 0; k--) doc.removePage(k);
  for (const p of order) {
    const pg = pageFor.get(p)!;
    doc.addPage(pg);
    pg.setRotation(degrees(normalizePageRotation(pg.getRotation().angle + (S.prot[p] ?? 0))));
  }

  const embedded: Record<string, PDFImage> = {};
  for (const it of S.items) {
    const page = pageFor.get(it.p);
    if (!page) continue;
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

  for (const p of order) {
    const page = pageFor.get(p);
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
