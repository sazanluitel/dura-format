/** The pure rules of Compress PDF: what each strength means, which images can be redone, and the size search. */

/** 0 = lightest touch, 100 = smallest file. */
export const MIN_LEVEL = 0;
export const MAX_LEVEL = 100;
export const DEFAULT_LEVEL = 50;

export interface LevelSettings {
  /** JPEG quality, 1 to 100. */
  quality: number;
  /** Images are not kept sharper than this, measured on the largest page that shows them. */
  dpi: number;
}

const clampLevel = (level: number): number =>
  Number.isFinite(level) ? Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(level))) : DEFAULT_LEVEL;

/**
 * Light keeps print quality (quality 85, 300 dpi); Strong is for reading on screen (quality 30, 72 dpi).
 * DPI falls geometrically, so the middle (about 150 dpi) is the usual "ebook" setting.
 */
export function levelSettings(level: number): LevelSettings {
  const t = clampLevel(level) / MAX_LEVEL;
  return {
    quality: Math.round(85 - 55 * t),
    dpi: Math.round(300 * Math.pow(72 / 300, t)),
  };
}

export function levelName(level: number): string {
  const l = clampLevel(level);
  return l < 34 ? 'Light' : l < 67 ? 'Medium' : 'Strong';
}

/**
 * The size an image needs to be at `dpi` when it fills a page whose long side is `pageLongPt` points.
 * An image is never shown larger than its page, so this never makes it too small to look sharp there.
 */
export function targetPixels(w: number, h: number, pageLongPt: number, dpi: number): [number, number] {
  if (!(w > 0 && h > 0)) return [Math.max(1, w | 0), Math.max(1, h | 0)];
  const needed = (Math.max(pageLongPt, 72) / 72) * Math.max(dpi, 1);
  const k = Math.min(1, needed / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** Very large images would need more memory than a browser tab can have; they are left as they are. */
export const MAX_PIXELS = 50_000_000;
/** Small images (icons, logos) save almost nothing and are often line art that JPEG would blur. */
export const MIN_BYTES = 8 * 1024;
/** A redone image must save at least this share of its size, or the original is kept. */
export const KEEP_RATIO = 0.9;

/** What the PDF says about one image, as plain values. */
export interface ImageFacts {
  width: number;
  height: number;
  bitsPerComponent: number;
  /** Stream filters, in order; empty when there are none. */
  filters: string[];
  /** 1 (gray), 3 (RGB), 4 (CMYK), or 0 when the colour space is something else (Indexed, Lab, Separation). */
  components: number;
  imageMask: boolean;
  hasDecode: boolean;
  /** A colour-key mask (/Mask as an array) depends on exact colours, which JPEG does not keep. */
  colorKeyMask: boolean;
  /** Used as another image's soft mask (transparency); kept exact. */
  isSoftMask: boolean;
  /** Bytes of the stream as stored. */
  size: number;
}

export type ImagePlan =
  { redo: true; source: 'jpeg' | 'pixels'; components: 1 | 3 } | { redo: false; reason: string };

/** Whether an image can be re-encoded as a smaller JPEG without changing how it looks beyond compression. */
export function planImage(f: ImageFacts): ImagePlan {
  const skip = (reason: string): ImagePlan => ({ redo: false, reason });
  if (f.imageMask) return skip('stencil mask');
  if (f.isSoftMask) return skip('transparency mask');
  if (f.colorKeyMask) return skip('colour-key mask');
  if (f.hasDecode) return skip('custom decode');
  if (f.bitsPerComponent !== 8) return skip('not 8-bit');
  if (f.components !== 1 && f.components !== 3) return skip('colour space');
  if (!(f.width > 0 && f.height > 0) || f.width * f.height > MAX_PIXELS) return skip('size');
  if (f.size < MIN_BYTES) return skip('small');
  const [first, ...rest] = f.filters;
  if (rest.length) return skip('filters');
  const components = f.components;
  if (first === 'DCTDecode') return { redo: true, source: 'jpeg', components };
  if (first === 'FlateDecode' || first === undefined) return { redo: true, source: 'pixels', components };
  return skip('filters');
}

/** Number of colour components in a JPEG (from its frame header), or 0 if it cannot be read. */
export function jpegComponents(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return 0;
    const m = b[i + 1]!;
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m === 0xd9 || m === 0xda) return 0;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return i + 9 < b.length ? b[i + 9]! : 0;
    }
    if (len < 2) return 0;
    i += 2 + len;
  }
  return 0;
}

/**
 * Undoes a PNG predictor (PDF /Predictor 10..15) on 8-bit rows: each row starts with a filter byte.
 * Returns the bare pixel rows, or throws if the data does not match the image size.
 */
export function undoPngPredictor(
  data: Uint8Array,
  width: number,
  height: number,
  colors: number,
): Uint8Array {
  const bpp = colors;
  const rowLen = width * colors;
  if (data.length < (rowLen + 1) * height) throw new Error('Image data is shorter than its size');
  const out = new Uint8Array(rowLen * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (rowLen + 1)]!;
    const src = y * (rowLen + 1) + 1;
    const dst = y * rowLen;
    const up = dst - rowLen;
    for (let x = 0; x < rowLen; x++) {
      const raw = data[src + x]!;
      const a = x >= bpp ? out[dst + x - bpp]! : 0;
      const b = y > 0 ? out[up + x]! : 0;
      const c = x >= bpp && y > 0 ? out[up + x - bpp]! : 0;
      let v: number;
      switch (filter) {
        case 0:
          v = raw;
          break;
        case 1:
          v = raw + a;
          break;
        case 2:
          v = raw + b;
          break;
        case 3:
          v = raw + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Error(`Unknown PNG row filter ${filter}`);
      }
      out[dst + x] = v & 0xff;
    }
  }
  return out;
}

/** Undoes TIFF predictor 2 (horizontal differencing) on 8-bit rows, in place. */
export function undoTiffPredictor(
  data: Uint8Array,
  width: number,
  height: number,
  colors: number,
): Uint8Array {
  const rowLen = width * colors;
  if (data.length < rowLen * height) throw new Error('Image data is shorter than its size');
  for (let y = 0; y < height; y++) {
    const row = y * rowLen;
    for (let x = colors; x < rowLen; x++) data[row + x] = (data[row + x]! + data[row + x - colors]!) & 0xff;
  }
  return data;
}

/** Gray or RGB rows to RGBA, which the encoder takes. */
export function toRgba(px: Uint8Array, width: number, height: number, colors: 1 | 3): Uint8ClampedArray {
  const n = width * height;
  if (px.length < n * colors) throw new Error('Image data is shorter than its size');
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, s = 0, d = 0; i < n; i++, s += colors, d += 4) {
    if (colors === 1) out[d] = out[d + 1] = out[d + 2] = px[s]!;
    else {
      out[d] = px[s]!;
      out[d + 1] = px[s + 1]!;
      out[d + 2] = px[s + 2]!;
    }
    out[d + 3] = 255;
  }
  return out;
}

export interface FitResult<T> {
  level: number;
  result: T;
  fits: boolean;
  passes: number;
}

/**
 * Finds the lightest level whose file fits under `target`. Each pass is a full compression, so at most
 * `maxPasses` are run: the strongest first (if even that is too big, nothing will fit), then halving.
 */
export async function fitLevel<T>(
  run: (level: number) => Promise<{ size: number; result: T }>,
  target: number,
  opts: {
    maxPasses?: number;
    onPass?: (pass: number, maxPasses: number) => void;
    /** True when more passes cannot change the result. */
    stop?: () => boolean;
  } = {},
): Promise<FitResult<T>> {
  const maxPasses = Math.max(1, opts.maxPasses ?? 5);
  let passes = 0;
  const pass = async (level: number) => {
    passes++;
    opts.onPass?.(passes, maxPasses);
    return run(level);
  };
  const strongest = await pass(MAX_LEVEL);
  let best: FitResult<T> = {
    level: MAX_LEVEL,
    result: strongest.result,
    fits: strongest.size <= target,
    passes,
  };
  if (!best.fits || opts.stop?.()) return { ...best, passes };
  let lo = MIN_LEVEL;
  let hi = MAX_LEVEL;
  while (passes < maxPasses && hi - lo > 2 && !opts.stop?.()) {
    const mid = Math.round((lo + hi) / 2);
    const r = await pass(mid);
    if (r.size <= target) {
      best = { level: mid, result: r.result, fits: true, passes };
      hi = mid;
    } else lo = mid;
  }
  return { ...best, passes };
}

/** "report.pdf" → "report-compressed.pdf". */
export function compressedName(name: string): string {
  const base = name.replace(/\.pdf$/i, '').trim() || 'document';
  return `${base}-compressed.pdf`;
}

export interface PdfCompressSettings {
  mode: 'level' | 'target';
  level: number;
  /** Bytes. */
  target: number;
}

export const DEFAULT_PDF_SETTINGS: PdfCompressSettings = {
  mode: 'level',
  level: DEFAULT_LEVEL,
  target: 2 * 1024 * 1024,
};
const MAX_TARGET = 4 * 1024 * 1024 * 1024;

/** Settings from storage: anything missing or out of range falls back to the default. */
export function parsePdfSettings(raw: unknown): PdfCompressSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_PDF_SETTINGS;
  const n = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
  return {
    mode: o.mode === 'target' ? 'target' : 'level',
    level: n(o.level, MIN_LEVEL, MAX_LEVEL, d.level),
    target: n(o.target, 1024, MAX_TARGET, d.target),
  };
}
