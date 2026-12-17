import { clamp } from '../geometry';
import { MAX_SCALE, MIN_SCALE } from '../state';

export const clampScale = (s: number, min = MIN_SCALE, max = MAX_SCALE): number =>
  clamp(Math.round(s * 100) / 100, min, max);

// One mouse-wheel notch (100 px) gives about the same step as the zoom buttons (x1.15).
const WHEEL_RATE = 0.0015;
const LINE_PX = 40;
const PAGE_PX = 800;

/** Zoom factor for one Ctrl+wheel event. Works for mouse wheels and touchpad pinch (small deltas). */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * PAGE_PX : deltaY;
  // Cap a single event so a fast flick cannot jump from 50% to 300% at once.
  return Math.exp(-clamp(px, -300, 300) * WHEEL_RATE);
}

/** Reads a typed zoom such as "85", "85%" or " 120 % ". Returns the scale (0.85) or null if invalid. */
export function parseZoomInput(text: string, min = MIN_SCALE, max = MAX_SCALE): number | null {
  const m = /^\s*(\d{1,4}(?:[.,]\d+)?)\s*%?\s*$/.exec(text);
  if (!m) return null;
  const pct = parseFloat(m[1]!.replace(',', '.'));
  if (!Number.isFinite(pct) || pct <= 0) return null;
  return clampScale(pct / 100, min, max);
}

export const formatZoom = (scale: number): string => `${Math.round(scale * 100)}%`;

/**
 * Scroll change that keeps a point fixed on screen while a page is resized.
 * `before`/`after` are the page's screen rectangles; (x, y) is the fixed screen point.
 */
export function anchorScroll(
  before: { left: number; top: number; width: number; height: number },
  after: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): { dx: number; dy: number } {
  const fx = before.width ? (x - before.left) / before.width : 0;
  const fy = before.height ? (y - before.top) / before.height : 0;
  return { dx: after.left + fx * after.width - x, dy: after.top + fy * after.height - y };
}

export type FitMode = 'width' | 'page' | 'actual';

/**
 * Zoom that fits a page of `page` points into a view of `view` CSS pixels: its width ('width'), the whole
 * page ('page'), or 100% ('actual'). Clamped to the zoom limits.
 */
export function fitScale(
  mode: FitMode,
  page: { w: number; h: number },
  view: { w: number; h: number },
  min = MIN_SCALE,
  max = MAX_SCALE,
): number {
  if (mode === 'actual' || !(page.w > 0) || !(page.h > 0)) return clampScale(1, min, max);
  const byWidth = view.w / page.w;
  const s = mode === 'width' ? byWidth : Math.min(byWidth, view.h / page.h);
  // Rounded down so the fitted page never overflows by a rounding pixel.
  return clamp(Math.floor(s * 100) / 100, min, max);
}

/** Reads a typed page number; null unless it is a whole number from 1 to `count`. */
export function parsePageInput(text: string, count: number): number | null {
  const m = /^\s*(\d{1,6})\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= count ? n : null;
}
