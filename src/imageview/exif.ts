/**
 * A small EXIF reader for the image viewer's Info panel: camera, lens, exposure, date and GPS.
 * Files are untrusted, so every offset is bounds-checked, IFD loops are cut off and strings are capped.
 */
export interface ExifInfo {
  make?: string;
  model?: string;
  lens?: string;
  software?: string;
  /** "2026:12:17 14:05:09" as written by the camera (local time, no zone). */
  taken?: string;
  /** Seconds. */
  exposure?: number;
  fNumber?: number;
  iso?: number;
  /** Millimetres. */
  focalLength?: number;
  orientation?: number;
  gps?: { lat: number; lon: number; alt?: number };
}

const MAX_ENTRIES = 512;
const MAX_STRING = 200;

class Reader {
  constructor(
    readonly b: Uint8Array,
    readonly le: boolean,
  ) {}
  ok = (at: number, len: number): boolean => at >= 0 && len >= 0 && at + len <= this.b.length;
  u16(at: number): number {
    if (!this.ok(at, 2)) throw new RangeError('EXIF out of bounds');
    const [a, c] = [this.b[at]!, this.b[at + 1]!];
    return this.le ? a | (c << 8) : (a << 8) | c;
  }
  u32(at: number): number {
    if (!this.ok(at, 4)) throw new RangeError('EXIF out of bounds');
    const [a, c, d, e] = [this.b[at]!, this.b[at + 1]!, this.b[at + 2]!, this.b[at + 3]!];
    return (this.le ? a | (c << 8) | (d << 16) | (e << 24) : (a << 24) | (c << 16) | (d << 8) | e) >>> 0;
  }
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

interface Entry {
  type: number;
  count: number;
  /** Where the value's bytes start. */
  at: number;
}

function readIfd(r: Reader, offset: number, seen: Set<number>): Map<number, Entry> {
  const out = new Map<number, Entry>();
  if (seen.has(offset) || !r.ok(offset, 2)) return out;
  seen.add(offset);
  const n = Math.min(r.u16(offset), MAX_ENTRIES);
  for (let i = 0; i < n; i++) {
    const e = offset + 2 + i * 12;
    if (!r.ok(e, 12)) break;
    const type = r.u16(e + 2);
    const count = r.u32(e + 4);
    const size = TYPE_SIZE[type];
    if (!size || count > 1_000_000) continue;
    const at = size * count <= 4 ? e + 8 : r.u32(e + 8);
    if (!r.ok(at, size * count)) continue;
    out.set(r.u16(e), { type, count, at });
  }
  return out;
}

function str(r: Reader, e: Entry | undefined): string | undefined {
  if (!e || e.type !== 2) return undefined;
  let s = '';
  for (let i = 0; i < Math.min(e.count, MAX_STRING); i++) {
    const c = r.b[e.at + i]!;
    if (c === 0) break;
    // Control characters have no place in a camera name; drop them.
    s += c < 0x20 || c === 0x7f ? '' : String.fromCharCode(c);
  }
  s = s.trim();
  return s || undefined;
}

function num(r: Reader, e: Entry | undefined, index = 0): number | undefined {
  if (!e || index >= e.count) return undefined;
  switch (e.type) {
    case 1:
    case 7:
      return r.b[e.at + index];
    case 3:
      return r.u16(e.at + index * 2);
    case 4:
      return r.u32(e.at + index * 4);
    case 9:
      return r.u32(e.at + index * 4) | 0;
    case 5:
    case 10: {
      let n = r.u32(e.at + index * 8);
      let d = r.u32(e.at + index * 8 + 4);
      if (e.type === 10) {
        n |= 0;
        d |= 0;
      }
      return d === 0 ? undefined : n / d;
    }
    default:
      return undefined;
  }
}

function degrees(r: Reader, e: Entry | undefined, ref: string | undefined): number | undefined {
  const [d, m, s] = [num(r, e, 0), num(r, e, 1), num(r, e, 2)];
  if (d === undefined || m === undefined || s === undefined) return undefined;
  const v = d + m / 60 + s / 3600;
  if (!Number.isFinite(v)) return undefined;
  return ref === 'S' || ref === 'W' ? -v : v;
}

/** Parses a TIFF-structured EXIF block (what follows "Exif\0\0"). Returns null if it is not one. */
export function parseTiffExif(b: Uint8Array): ExifInfo | null {
  if (b.length < 8) return null;
  const order = String.fromCharCode(b[0]!, b[1]!);
  if (order !== 'II' && order !== 'MM') return null;
  const r = new Reader(b, order === 'II');
  try {
    if (r.u16(2) !== 42) return null;
    const seen = new Set<number>();
    const ifd0 = readIfd(r, r.u32(4), seen);
    const exifAt = num(r, ifd0.get(0x8769));
    const exif = exifAt !== undefined ? readIfd(r, exifAt, seen) : new Map<number, Entry>();
    const gpsAt = num(r, ifd0.get(0x8825));
    const gpsIfd = gpsAt !== undefined ? readIfd(r, gpsAt, seen) : new Map<number, Entry>();

    const info: ExifInfo = {
      make: str(r, ifd0.get(0x010f)),
      model: str(r, ifd0.get(0x0110)),
      software: str(r, ifd0.get(0x0131)),
      orientation: num(r, ifd0.get(0x0112)),
      taken: str(r, exif.get(0x9003)) ?? str(r, ifd0.get(0x0132)),
      exposure: num(r, exif.get(0x829a)),
      fNumber: num(r, exif.get(0x829d)),
      iso: num(r, exif.get(0x8827)),
      focalLength: num(r, exif.get(0x920a)),
      lens: str(r, exif.get(0xa434)),
    };
    const lat = degrees(r, gpsIfd.get(2), str(r, gpsIfd.get(1)));
    const lon = degrees(r, gpsIfd.get(4), str(r, gpsIfd.get(3)));
    if (lat !== undefined && lon !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      let alt = num(r, gpsIfd.get(6));
      if (alt !== undefined && num(r, gpsIfd.get(5)) === 1) alt = -alt;
      info.gps = { lat, lon, ...(alt !== undefined && Number.isFinite(alt) ? { alt } : {}) };
    }
    for (const k of Object.keys(info) as (keyof ExifInfo)[]) if (info[k] === undefined) delete info[k];
    return info;
  } catch (err) {
    if (err instanceof RangeError) return null;
    throw err;
  }
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0];
const hasExifHeader = (b: Uint8Array, at: number): boolean => EXIF_HEADER.every((v, i) => b[at + i] === v);

/** The raw EXIF block of a JPEG, PNG or WebP file, or null. */
export function findExifBlock(b: Uint8Array): Uint8Array | null {
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      // Image data starts here; EXIF always comes before it.
      if (marker === 0xda || marker === 0xd9) break;
      const len = (b[i + 2]! << 8) | b[i + 3]!;
      if (len < 2) break;
      if (marker === 0xe1 && hasExifHeader(b, i + 4))
        return b.subarray(i + 10, Math.min(b.length, i + 2 + len));
      i += 2 + len;
    }
    return null;
  }
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    let i = 8;
    for (let n = 0; n < 10_000 && i + 8 <= b.length; n++) {
      const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
      const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
      if (type === 'eXIf') return b.subarray(i + 8, Math.min(b.length, i + 8 + len));
      if (type === 'IEND' || type === 'IDAT') break;
      i += 12 + len;
    }
    return null;
  }
  const riff = String.fromCharCode(...b.subarray(0, 4));
  const webp = String.fromCharCode(...b.subarray(8, 12));
  if (riff === 'RIFF' && webp === 'WEBP') {
    let i = 12;
    for (let n = 0; n < 10_000 && i + 8 <= b.length; n++) {
      const type = String.fromCharCode(...b.subarray(i, i + 4));
      const len = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24)) >>> 0;
      if (type === 'EXIF') {
        const start = hasExifHeader(b, i + 8) ? i + 14 : i + 8;
        return b.subarray(start, Math.min(b.length, i + 8 + len));
      }
      i += 8 + len + (len & 1);
    }
  }
  return null;
}

export function readExif(b: Uint8Array): ExifInfo | null {
  const block = findExifBlock(b);
  return block ? parseTiffExif(block) : null;
}

/** "1/250 s", "0.5 s", "2 s". */
export function formatExposure(seconds: number): string {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return '';
  if (seconds < 0.5) return `1/${Math.round(1 / seconds)} s`;
  return `${Math.round(seconds * 10) / 10} s`;
}

/** "2026-12-17 14:05" from EXIF's "2026:12:17 14:05:09"; other text is returned as written. */
export function formatTaken(s: string): string {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : s;
}
