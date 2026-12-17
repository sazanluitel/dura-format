/**
 * Page numbers and watermarks, drawn onto every page with pdf-lib. Text is drawn by the browser and placed
 * as an image, as text items are, so any script (Devanagari included) looks the same as on screen.
 */
import type { PDFDocument, PDFPage } from 'pdf-lib';
import { FONTS } from '../state';
import { imageDrawParams, normalizePageRotation } from '../geometry';
import {
  lastNumber,
  numberText,
  pageNumbers,
  placeBox,
  watermarkBox,
  WATERMARK_COLORS,
  type NumberSettings,
  type WatermarkSettings,
} from './stampMath';

interface TextImage {
  png: Uint8Array;
  /** Width / height. */
  ratio: number;
}

async function textImage(text: string, px: number, color: string, weight: number): Promise<TextImage> {
  const font = `${weight} ${px}px ${FONTS.sans}`;
  await document.fonts.load(font, text);
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) throw new Error('Canvas is not available');
  probe.font = font;
  const pad = Math.ceil(px * 0.15);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(probe.measureText(text).width) + pad * 2);
  c.height = Math.ceil(px * 1.35);
  const x = c.getContext('2d')!;
  x.font = font;
  x.fillStyle = color;
  x.textBaseline = 'middle';
  x.fillText(text, pad, c.height / 2);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('Could not draw the text');
  return { png: new Uint8Array(await blob.arrayBuffer()), ratio: c.width / c.height };
}

/** The page as the user sees it: its turn, and its width and height after that turn. */
function shown(page: PDFPage): { R: number; W: number; H: number } {
  const R = normalizePageRotation(page.getRotation().angle);
  const cb = page.getCropBox();
  return R % 180 ? { R, W: cb.height, H: cb.width } : { R, W: cb.width, H: cb.height };
}

/** Draws an image given its box on the displayed page (top-left origin), turned `r` degrees clockwise. */
function place(
  page: PDFPage,
  img: Awaited<ReturnType<PDFDocument['embedPng']>>,
  box: { x: number; y: number; w: number; h: number; r: number },
  opacity: number,
  degrees: typeof import('pdf-lib').degrees,
): void {
  const R = normalizePageRotation(page.getRotation().angle);
  const p = imageDrawParams(R, page.getCropBox(), box.x, box.y, box.w, box.h, box.r);
  page.drawImage(img, {
    x: p.x,
    y: p.y,
    width: p.width,
    height: p.height,
    rotate: degrees(p.rotate),
    opacity,
  });
}

async function load(bytes: Uint8Array) {
  const lib = await import('pdf-lib');
  const doc = await lib.PDFDocument.load(bytes);
  return { lib, doc };
}

/** Text images are drawn 4x larger than they appear, so they stay sharp when zoomed or printed. */
const SHARP = 4;

export async function addPageNumbers(bytes: Uint8Array, s: NumberSettings): Promise<Uint8Array> {
  const { lib, doc } = await load(bytes);
  const pages = doc.getPages();
  const numbers = pageNumbers(pages.length, s);
  const last = lastNumber(pages.length, s);
  for (let i = 0; i < pages.length; i++) {
    const n = numbers[i];
    if (n === null || n === undefined) continue;
    const page = pages[i]!;
    const t = await textImage(numberText(s.format, n, last), s.size * SHARP, '#111827', 400);
    const img = await doc.embedPng(t.png);
    const h = s.size * 1.35;
    const w = h * t.ratio;
    const { W, H } = shown(page);
    const at = placeBox(W, H, w, h, s.vertical, s.horizontal);
    place(page, img, { ...at, w, h, r: 0 }, 1, lib.degrees);
  }
  return doc.save();
}

export async function addWatermark(bytes: Uint8Array, s: WatermarkSettings): Promise<Uint8Array> {
  const { lib, doc } = await load(bytes);
  const t = await textImage(s.text, 160, WATERMARK_COLORS[s.color], 700);
  const img = await doc.embedPng(t.png);
  for (const page of doc.getPages()) {
    const { W, H } = shown(page);
    const { w, h, angle } = watermarkBox(W, H, t.ratio, s);
    // Rising from bottom left to top right: a turn against the clock.
    place(page, img, { x: (W - w) / 2, y: (H - h) / 2, w, h, r: -angle }, s.opacity / 100, lib.degrees);
  }
  return doc.save();
}
