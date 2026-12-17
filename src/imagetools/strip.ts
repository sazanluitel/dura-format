/**
 * Removes camera details, location and other hidden text from JPEG, PNG and WebP files without touching
 * the picture: the image data is copied byte for byte. A photo's rotation is kept, since it is stored in
 * the same EXIF block that is removed.
 */
import { findExifBlock, parseTiffExif } from '../imageview/exif';

export interface StripResult {
  bytes: Uint8Array;
  /** What was found and removed, in words for the user. */
  removed: string[];
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0];

/** A TIFF block holding nothing but the orientation. */
function orientationTiff(orientation: number): Uint8Array {
  return Uint8Array.from([
    0x49,
    0x49,
    0x2a,
    0,
    8,
    0,
    0,
    0,
    1,
    0,
    0x12,
    0x01,
    3,
    0,
    1,
    0,
    0,
    0,
    orientation,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
}

function orientationOf(b: Uint8Array): number {
  const block = findExifBlock(b);
  const o = block ? parseTiffExif(block)?.orientation : undefined;
  return o && o >= 2 && o <= 8 ? o : 1;
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const startsAt = (b: Uint8Array, at: number, text: string): boolean =>
  [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

function stripJpeg(b: Uint8Array): StripResult {
  const removed = new Set<string>();
  const orientation = orientationOf(b);
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  if (orientation !== 1) {
    const tiff = orientationTiff(orientation);
    const len = tiff.length + 8;
    parts.push(Uint8Array.from([0xff, 0xe1, len >> 8, len & 255, ...EXIF_HEADER]), tiff);
  }
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xda) break;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2 || i + 2 + len > b.length) throw new Error('This JPEG is damaged');
    const seg = b.subarray(i, i + 2 + len);
    const body = i + 4;
    let drop = false;
    if (marker === 0xe1) {
      drop = true;
      removed.add(startsAt(b, body, 'Exif') ? 'camera details and location (EXIF)' : 'XMP');
    } else if (marker === 0xed) {
      drop = true;
      removed.add('IPTC');
    } else if (marker === 0xfe) {
      drop = true;
      removed.add('comments');
    } else if (marker >= 0xe3 && marker <= 0xef && marker !== 0xee) {
      // APP3 to APP15 hold maker notes and editor data. APP14 (Adobe) says how colours are stored: kept.
      drop = true;
      removed.add('other hidden data');
    }
    if (!drop) parts.push(seg);
    i += 2 + len;
  }
  if (i >= b.length || b[i] !== 0xff) throw new Error('This JPEG is damaged');
  parts.push(b.subarray(i));
  return { bytes: concat(parts), removed: [...removed] };
}

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function stripPng(b: Uint8Array): StripResult {
  const removed = new Set<string>();
  const orientation = orientationOf(b);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    if (i + 12 + len > b.length) throw new Error('This PNG is damaged');
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    const chunk = b.subarray(i, i + 12 + len);
    if (type === 'eXIf') removed.add('camera details and location (EXIF)');
    else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') removed.add('text notes');
    else if (type === 'tIME') removed.add('date changed');
    else {
      // The orientation goes just before the image data, where the PNG spec wants eXIf.
      if (type === 'IDAT' && orientation !== 1 && !parts.some((p) => startsAt(p, 4, 'eXIf')))
        parts.push(pngChunk('eXIf', orientationTiff(orientation)));
      parts.push(chunk);
    }
    i += 12 + len;
    if (type === 'IEND') break;
  }
  return { bytes: concat(parts), removed: [...removed] };
}

function stripWebp(b: Uint8Array): StripResult {
  const removed = new Set<string>();
  const orientation = orientationOf(b);
  const chunks: Uint8Array[] = [];
  let i = 12;
  let vp8x: Uint8Array | null = null;
  while (i + 8 <= b.length) {
    const type = String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!);
    const len = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24)) >>> 0;
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > b.length) throw new Error('This WebP is damaged');
    const chunk = b.slice(i, Math.min(end, b.length));
    if (type === 'EXIF') removed.add('camera details and location (EXIF)');
    else if (type === 'XMP ') removed.add('XMP');
    else {
      if (type === 'VP8X') vp8x = chunk;
      chunks.push(chunk);
    }
    i = end;
  }
  if (orientation !== 1 && vp8x) {
    const tiff = concat([Uint8Array.from(EXIF_HEADER), orientationTiff(orientation)]);
    const head = Uint8Array.from([0x45, 0x58, 0x49, 0x46, tiff.length & 255, tiff.length >> 8, 0, 0]);
    chunks.push(concat([head, tiff, new Uint8Array(tiff.length & 1)]));
  }
  // VP8X flags say which extra chunks follow: EXIF is bit 3, XMP bit 2.
  if (vp8x) vp8x[8] = (vp8x[8]! & ~0x0c) | (orientation !== 1 ? 0x08 : 0);
  const body = concat(chunks);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  out.set(body, 12);
  return { bytes: out, removed: [...removed] };
}

/** Null for formats this cannot clean (they are re-encoded instead, which drops metadata anyway). */
export function stripMetadata(b: Uint8Array): StripResult | null {
  if (b[0] === 0xff && b[1] === 0xd8) return stripJpeg(b);
  if (startsAt(b, 0, '\x89PNG')) return stripPng(b);
  if (startsAt(b, 0, 'RIFF') && startsAt(b, 8, 'WEBP')) return stripWebp(b);
  return null;
}
