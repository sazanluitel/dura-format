import { isFull, type CropRect } from '../imagetools/crop';

/** Formats a marked-up image is saved in: the original's when a canvas can write it, otherwise PNG. */
export type EditFormat = 'jpeg' | 'png' | 'webp';

export function editFormat(mime: string): EditFormat {
  if (mime === 'image/jpeg') return 'jpeg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

export const EDIT_MIME: Record<EditFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const EXT: Record<EditFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

/** "IMG 4.JPEG", "jpeg" -> "IMG 4-edited.jpg"; the original file keeps its name and is never replaced. */
export function editedFileName(name: string, format: EditFormat): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, '').trim() || 'image';
  return `${base}-edited.${EXT[format]}`;
}

/** Whether the viewer shows the file as stored, so its own bytes can go into the PDF unchanged. */
export function isAsStored(v: {
  turns: number;
  flipX: boolean;
  flipY: boolean;
  crop: CropRect | null;
}): boolean {
  return ((v.turns % 4) + 4) % 4 === 0 && !v.flipX && !v.flipY && (v.crop === null || isFull(v.crop));
}

// Chromium refuses canvases with a side over 16384 px, and very large ones can exhaust memory.
const MAX_SIDE = 16384;
const MAX_PIXELS = 50_000_000;

/**
 * Pixels per point to draw the marked-up page at so the saved image has the picture's own size, shrunk
 * only when that would exceed what a canvas can hold.
 */
export function editScale(pageW: number, pageH: number, pxW: number): number {
  if (!(pageW > 0 && pageH > 0 && pxW > 0) || ![pageW, pageH, pxW].every(Number.isFinite)) {
    throw new RangeError('The image has no size');
  }
  const want = pxW / pageW;
  return Math.min(want, MAX_SIDE / Math.max(pageW, pageH), Math.sqrt(MAX_PIXELS / (pageW * pageH)));
}

/**
 * The saved image's exact size: the picture's own, or shrunk by the same factor as editScale. Page sizes
 * are rounded to hundredths of a point, so the drawn page can come out a pixel short and is fitted to this.
 */
export function editSize(pageW: number, pageH: number, pxW: number, pxH: number): { w: number; h: number } {
  if (!(pxH > 0) || !Number.isFinite(pxH)) throw new RangeError('The image has no size');
  const f = editScale(pageW, pageH, pxW) / (pxW / pageW);
  return { w: Math.max(1, Math.round(pxW * f)), h: Math.max(1, Math.round(pxH * f)) };
}

/** Size to redraw a turned and cropped picture at, at most MAX_PIXELS, keeping its shape. */
export function redrawSize(w: number, h: number): { w: number; h: number } {
  if (!(w > 0 && h > 0)) throw new RangeError('The image has no size');
  const s = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}
