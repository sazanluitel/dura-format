/** Settings of the image tools (compress, resize, convert), and the pure rules around them. */
export type OutFormat = 'jpeg' | 'webp' | 'avif' | 'png';
export type FormatChoice = 'same' | OutFormat;
/** Quality: the user picks it. Target: the file must fit under a size the user gives. */
export type SizeMode = 'quality' | 'target';
export type ResizeMode = 'none' | 'long' | 'percent';

export interface ToolSettings {
  format: FormatChoice;
  mode: SizeMode;
  /** 1 to 100. */
  quality: number;
  /** Bytes. */
  target: number;
  resize: ResizeMode;
  /** Pixels on the long side, for resize 'long'. */
  long: number;
  /** 1 to 100, for resize 'percent'. */
  percent: number;
}

export const DEFAULT_SETTINGS: ToolSettings = {
  format: 'same',
  mode: 'quality',
  quality: 75,
  target: 200 * 1024,
  resize: 'none',
  long: 1920,
  percent: 50,
};

export const MAX_TARGET = 1024 * 1024 * 1024;
export const MAX_SIDE = 16384;

export const EXTENSION: Record<OutFormat, string> = { jpeg: 'jpg', webp: 'webp', avif: 'avif', png: 'png' };
export const MIME: Record<OutFormat, string> = {
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  png: 'image/png',
};
export const LABEL: Record<OutFormat, string> = { jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', png: 'PNG' };

export const isLossy = (f: OutFormat): boolean => f !== 'png';

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

/** Settings from storage or elsewhere: anything missing or out of range falls back to the default. */
export function parseSettings(raw: unknown): ToolSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    format: pick(o.format, ['same', 'jpeg', 'webp', 'avif', 'png'] as const, d.format),
    mode: pick(o.mode, ['quality', 'target'] as const, d.mode),
    quality: num(o.quality, 1, 100, d.quality),
    target: num(o.target, 1024, MAX_TARGET, d.target),
    resize: pick(o.resize, ['none', 'long', 'percent'] as const, d.resize),
    long: num(o.long, 16, MAX_SIDE, d.long),
    percent: num(o.percent, 1, 100, d.percent),
  };
}

/** "Same as original" keeps JPEG, PNG, WebP and AVIF; anything else (GIF, BMP, SVG, ICO) becomes PNG. */
export function resolveFormat(choice: FormatChoice, sourceMime: string): OutFormat {
  if (choice !== 'same') return choice;
  const same = (Object.keys(MIME) as OutFormat[]).find((f) => MIME[f] === sourceMime);
  return same ?? 'png';
}

/** "photo.JPG" + webp → "photo-compressed.webp". */
export function outputName(name: string, format: OutFormat, suffix = 'compressed'): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, '').trim() || 'image';
  return `${base}-${suffix}.${EXTENSION[format]}`;
}

/** The output size in pixels for an image of w x h. Never enlarges; keeps the aspect ratio. */
export function outputSize(
  w: number,
  h: number,
  s: Pick<ToolSettings, 'resize' | 'long' | 'percent'>,
): [number, number] {
  if (!(w > 0 && h > 0)) return [Math.max(1, w | 0), Math.max(1, h | 0)];
  let k = 1;
  if (s.resize === 'long') k = Math.min(1, s.long / Math.max(w, h));
  else if (s.resize === 'percent') k = Math.min(1, s.percent / 100);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** A size typed by the user ("150", "1.5") in KB or MB, as bytes; null if it is not a usable size. */
export function parseTarget(text: string, unit: 'KB' | 'MB'): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const bytes = Math.round(Number(t) * (unit === 'MB' ? 1024 * 1024 : 1024));
  return bytes >= 1024 && bytes <= MAX_TARGET ? bytes : null;
}

/** "-87%" for a smaller file, "+12%" for a larger one. */
export function sizeChange(before: number, after: number): string {
  if (!(before > 0)) return '';
  const pct = Math.round(((after - before) / before) * 100);
  return pct === 0 ? '0%' : pct > 0 ? `+${pct}%` : `\u2212${-pct}%`;
}
