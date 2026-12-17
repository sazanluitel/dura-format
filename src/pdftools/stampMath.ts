/** Pure rules of Page numbers and Watermark: texts, positions and stored settings. */

export type NumberFormat = 'n' | 'page-n' | 'page-n-of' | 'n-slash';
export type Vertical = 'top' | 'bottom';
export type Horizontal = 'left' | 'center' | 'right';

export interface NumberSettings {
  format: NumberFormat;
  vertical: Vertical;
  horizontal: Horizontal;
  /** The number the first numbered page shows. */
  start: number;
  /** Leave the first page (a cover) without a number; counting still starts at `start` on page 2. */
  skipFirst: boolean;
  /** Points. */
  size: number;
}

export const DEFAULT_NUMBERS: NumberSettings = {
  format: 'page-n-of',
  vertical: 'bottom',
  horizontal: 'center',
  start: 1,
  skipFirst: false,
  size: 10,
};

export const NUMBER_FORMATS: Record<NumberFormat, string> = {
  n: '1',
  'page-n': 'Page 1',
  'page-n-of': 'Page 1 of 10',
  'n-slash': '1 / 10',
};

export function numberText(format: NumberFormat, n: number, total: number): string {
  switch (format) {
    case 'n':
      return String(n);
    case 'page-n':
      return `Page ${n}`;
    case 'page-n-of':
      return `Page ${n} of ${total}`;
    case 'n-slash':
      return `${n} / ${total}`;
  }
}

/**
 * The number each page shows (null: none), for `pages` pages. "of N" counts only numbered pages, so a
 * skipped cover does not make the last page say "Page 9 of 10".
 */
export function pageNumbers(
  pages: number,
  s: Pick<NumberSettings, 'start' | 'skipFirst'>,
): (number | null)[] {
  return Array.from({ length: pages }, (_, i) => {
    if (s.skipFirst && i === 0) return null;
    return s.start + i - (s.skipFirst ? 1 : 0);
  });
}

/** The last number shown, used for "of N". */
export function lastNumber(pages: number, s: Pick<NumberSettings, 'start' | 'skipFirst'>): number {
  return s.start + pages - 1 - (s.skipFirst ? 1 : 0);
}

/** Margin from the page edge to a page number, in points (about 10 mm). */
export const EDGE = 28;

/** Where a box of w x h goes on a displayed page of W x H (top-left origin, points). */
export function placeBox(
  W: number,
  H: number,
  w: number,
  h: number,
  v: Vertical,
  hz: Horizontal,
  edge = EDGE,
): { x: number; y: number } {
  const m = Math.min(edge, W / 4, H / 4);
  const x = hz === 'left' ? m : hz === 'right' ? W - m - w : (W - w) / 2;
  const y = v === 'top' ? m : H - m - h;
  return { x, y };
}

export type WatermarkColor = 'gray' | 'red' | 'blue';

export interface WatermarkSettings {
  text: string;
  color: WatermarkColor;
  /** 5 to 100 (%). */
  opacity: number;
  diagonal: boolean;
  /** Share of the page the text spans, 20 to 100 (%). */
  scale: number;
}

export const DEFAULT_WATERMARK: WatermarkSettings = {
  text: 'CONFIDENTIAL',
  color: 'gray',
  opacity: 25,
  diagonal: true,
  scale: 60,
};

export const WATERMARK_COLORS: Record<WatermarkColor, string> = {
  gray: '#6b7280',
  red: '#dc2626',
  blue: '#2563eb',
};

export const MAX_WATERMARK = 60;

/**
 * Size of the watermark on a W x H page for text whose width is `ratio` times its height. Diagonal text
 * spans the diagonal; it is also kept inside the page when the page is narrow.
 */
export function watermarkBox(
  W: number,
  H: number,
  ratio: number,
  s: Pick<WatermarkSettings, 'diagonal' | 'scale'>,
): { w: number; h: number; angle: number } {
  const k = Math.min(100, Math.max(20, s.scale)) / 100;
  const angle = s.diagonal ? (Math.atan2(H, W) * 180) / Math.PI : 0;
  const span = (s.diagonal ? Math.hypot(W, H) : W) * k;
  let w = span;
  let h = w / Math.max(ratio, 0.1);
  // Never taller than a third of the page, for short words like "OK".
  if (h > H / 3) {
    h = H / 3;
    w = h * ratio;
  }
  return { w, h, angle };
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
  allowed.includes(v as T) ? (v as T) : d;
const int = (v: unknown, min: number, max: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d;

export function parseNumberSettings(raw: unknown): NumberSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_NUMBERS;
  return {
    format: pick(o.format, Object.keys(NUMBER_FORMATS) as NumberFormat[], d.format),
    vertical: pick(o.vertical, ['top', 'bottom'] as const, d.vertical),
    horizontal: pick(o.horizontal, ['left', 'center', 'right'] as const, d.horizontal),
    start: int(o.start, 0, 99999, d.start),
    skipFirst: typeof o.skipFirst === 'boolean' ? o.skipFirst : d.skipFirst,
    size: int(o.size, 6, 36, d.size),
  };
}

export function parseWatermarkSettings(raw: unknown): WatermarkSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_WATERMARK;
  const text = typeof o.text === 'string' ? o.text.replace(/\s+/g, ' ').trim().slice(0, MAX_WATERMARK) : '';
  return {
    text: text || d.text,
    color: pick(o.color, ['gray', 'red', 'blue'] as const, d.color),
    opacity: int(o.opacity, 5, 100, d.opacity),
    diagonal: typeof o.diagonal === 'boolean' ? o.diagonal : d.diagonal,
    scale: int(o.scale, 20, 100, d.scale),
  };
}
