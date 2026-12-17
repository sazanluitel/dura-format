export type ImageKind = 'jpeg' | 'png' | 'other';

/** Identifies JPEG and PNG by their first bytes; the file extension or browser type can be wrong. */
export function sniffImage(bytes: Uint8Array): ImageKind {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'png';
  return 'other';
}

/**
 * The EXIF orientation of a JPEG (1 = upright, 2-8 = mirrored or turned), or 1 when it has none.
 * Phone photos are often stored sideways with this flag, which a PDF would ignore. Malformed data
 * reads as 1 rather than failing, because the photo itself is still usable.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (sniffImage(bytes) !== 'jpeg') return 1;
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) return 1;
    const marker = bytes[pos + 1]!;
    // Start of scan or end of image: no more headers follow.
    if (marker === 0xda || marker === 0xd9) return 1;
    const len = view.getUint16(pos + 2);
    if (len < 2) return 1;
    if (marker === 0xe1 && pos + 10 <= bytes.length && readAscii(bytes, pos + 4, 6) === 'Exif\0\0') {
      return exifOrientation(view, pos + 10, Math.min(bytes.length, pos + 2 + len));
    }
    pos += 2 + len;
  }
  return 1;
}

function readAscii(bytes: Uint8Array, start: number, n: number): string {
  let s = '';
  for (let i = start; i < start + n; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

function exifOrientation(view: DataView, tiff: number, end: number): number {
  if (tiff + 8 > end) return 1;
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return 1;
  const little = order === 0x4949;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > end) return 1;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (view.getUint16(entry, little) === 0x0112) {
      const v = view.getUint16(entry + 8, little);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

const A4: [number, number] = [595.28, 841.89];

/**
 * Page size in points for an image page: the image at 96 dpi (as browsers show it), shrunk to fit A4 in
 * the image's own orientation when larger, so phone photos do not become poster-sized pages.
 */
export function imagePageSize(pxW: number, pxH: number): { w: number; h: number } {
  if (!(pxW > 0 && pxH > 0) || !Number.isFinite(pxW) || !Number.isFinite(pxH)) {
    throw new RangeError('The image has no size');
  }
  const w = pxW * 0.75;
  const h = pxH * 0.75;
  const [bw, bh] = w > h ? [A4[1], A4[0]] : A4;
  const s = Math.min(1, bw / w, bh / h);
  return { w: Math.round(w * s * 100) / 100, h: Math.round(h * s * 100) / 100 };
}

// Browsers refuse or crash on very large canvases; these stay well inside every current limit.
const MAX_SIDE = 10000;
const MAX_AREA = 40_000_000;

/** Pixels per point for saving a page of w x h points as an image at `dpi`, capped to a safe size. */
export function exportScale(w: number, h: number, dpi = 200): number {
  if (!(w > 0 && h > 0)) throw new RangeError('The page has no size');
  return Math.min(dpi / 72, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
}

/** "report.pdf", page 3, "jpg" -> "report-page-3.jpg". */
export function pageImageFileName(name: string, page: number, ext: 'jpg' | 'png'): string {
  const base = name.replace(/\.pdf$/i, '') || 'document';
  return `${base}-page-${page}.${ext}`;
}

/** "scan 1.jpeg" -> "scan 1.pdf": the name a PDF made from images is saved under. */
export function pdfNameForImage(name: string): string {
  return `${name.replace(/\.[a-z0-9]{1,5}$/i, '') || 'images'}.pdf`;
}

/** "report.pdf", "docx" -> "report.docx": the name a Word or Excel copy of the document is saved under. */
export function officeFileName(name: string, ext: 'docx' | 'xlsx' | 'txt'): string {
  return `${name.replace(/\.pdf$/i, '') || 'document'}.${ext}`;
}

export function mimeFor(fileName: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'avif') return 'image/avif';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === 'txt') return 'text/plain;charset=utf-8';
  return 'application/octet-stream';
}
