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

type PdfLib = typeof import('pdf-lib');
type PdfDoc = import('pdf-lib').PDFDocument;

// pdf-lib is only needed when saving, so it is loaded on demand to keep start-up light.
const loadPdfLib = (): Promise<PdfLib> => import('pdf-lib');

/** Groups pages by the file they come from, keeping their order within each file. */
function bySource(order: readonly number[]): Map<Source, number[]> {
  const groups = new Map<Source, number[]>();
  for (const p of order) {
    const ref = pageRef(p)!;
    groups.set(ref.source, [...(groups.get(ref.source) ?? []), p]);
  }
  return groups;
}

/** Copies the listed pages of `from` into `doc`, one call per file so shared fonts and images are copied once. */
async function copyInto(
  doc: PdfDoc,
  from: PdfDoc,
  keys: number[],
  pageFor: Map<number, PDFPage>,
): Promise<void> {
  const copied = await doc.copyPages(
    from,
    keys.map((p) => pageRef(p)!.index),
  );
  keys.forEach((p, k) => pageFor.set(p, copied[k]!));
}

/** Adds the pages to `doc` in order, applies the user's rotations, then draws everything placed on them. */
async function assemble(
  lib: PdfLib,
  doc: PdfDoc,
  order: readonly number[],
  pageFor: Map<number, PDFPage>,
): Promise<void> {
  const { degrees } = lib;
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
}

/**
 * Builds a PDF of the given pages, in the given order (default: every displayed page): applies rotations,
 * then draws images, text (as 4x images) and each page's ink layer (3x). The original bytes are not modified.
 *
 * The first opened file is the base, so its metadata, outline and form fields are kept; pages of other
 * files are copied in. Pages of the base that are not listed are dropped.
 */
/**
 * Encrypted files are decrypted when opened; if that failed, pdf-lib would save unreadable pages.
 * Saving as images (pdf.js) still works and is what the message suggests.
 */
function refuseLocked(order: readonly number[]): void {
  if (order.some((p) => pageRef(p)?.source.locked))
    throw new Error(
      'this PDF is protected, and its protection could not be removed to save it as a PDF. Save as JPG or PNG works',
    );
}

/** Whether any page shown comes from a file that needed a password to open. */
export const fromPasswordFile = (order: readonly number[] = S.pord): boolean =>
  order.some((p) => pageRef(p)?.source.protection === 'password');

/**
 * The PDF as it should be saved. When nothing was changed (one file, every page in its own order, no
 * turns, nothing added), that is the original file, which skips a full rebuild of a large PDF.
 */
export async function currentPdf(): Promise<Uint8Array> {
  const only = sourceList().length === 1 ? sourceList()[0]! : null;
  const untouched =
    only &&
    !only.locked &&
    S.pord.length === only.proxies.length &&
    S.pord.every((p, i) => pageRef(p)?.source === only && pageRef(p)?.index === i && !S.prot[p]) &&
    !S.items.length &&
    !S.strokes.length;
  return untouched ? only.bytes : buildPdf(S.pord);
}

export async function buildPdf(order: readonly number[] = S.pord): Promise<Uint8Array> {
  const base = sourceList()[0];
  if (!base) throw new Error('No PDF is open');
  checkOrder(order);
  refuseLocked(order);
  const lib = await loadPdfLib();
  await loadTextFonts();
  const doc = await lib.PDFDocument.load(base.bytes, { ignoreEncryption: true });
  const basePages = doc.getPages();
  const pageFor = new Map<number, PDFPage>();
  for (const [src, keys] of bySource(order)) {
    if (src === base) {
      for (const p of keys) {
        const pg = basePages[pageRef(p)!.index];
        if (!pg) throw new Error(`Page ${pageRef(p)!.index + 1} is missing from ${base.name}`);
        pageFor.set(p, pg);
      }
    } else {
      await copyInto(doc, await lib.PDFDocument.load(src.bytes, { ignoreEncryption: true }), keys, pageFor);
    }
  }
  for (let k = basePages.length - 1; k >= 0; k--) doc.removePage(k);
  await assemble(lib, doc, order, pageFor);
  return doc.save();
}

/**
 * Builds one PDF per part (for Split), yielding each as soon as it is ready so it can be saved before the
 * next is built. Every source file is read once for all parts, instead of once per part.
 */
export async function* buildParts(parts: readonly (readonly number[])[]): AsyncGenerator<Uint8Array> {
  if (!sourceList().length) throw new Error('No PDF is open');
  if (!parts.length) throw new Error('There are no parts to save');
  for (const order of parts) {
    checkOrder(order);
    refuseLocked(order);
  }
  const lib = await loadPdfLib();
  await loadTextFonts();
  const loaded = new Map<Source, PdfDoc>();
  for (const order of parts) {
    const doc = await lib.PDFDocument.create();
    const pageFor = new Map<number, PDFPage>();
    for (const [src, keys] of bySource(order)) {
      let from = loaded.get(src);
      if (!from) {
        from = await lib.PDFDocument.load(src.bytes, { ignoreEncryption: true });
        loaded.set(src, from);
      }
      await copyInto(doc, from, keys, pageFor);
    }
    await assemble(lib, doc, order, pageFor);
    yield await doc.save();
  }
}
