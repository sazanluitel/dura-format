/**
 * Crop rectangles, as fractions (0 to 1) of the picture as shown: after its turn and flips. Fractions keep
 * a crop valid at any zoom and for the full-size picture the worker decodes. Pure, so it is tested.
 */

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/** Width / height of the crop box in pixels, or null for any shape. 'original' keeps the picture's shape. */
export type Aspect = 'free' | 'original' | '1:1' | '4:3' | '3:4' | '16:9' | '9:16' | '3:2' | '2:3';

export const ASPECTS: Aspect[] = ['free', 'original', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16'];

export function aspectRatio(a: Aspect, picW: number, picH: number): number | null {
  if (a === 'free') return null;
  if (a === 'original') return picW / picH;
  const [w, h] = a.split(':').map(Number) as [number, number];
  return w / h;
}

/** A crop smaller than this many pixels on a side would be a mistake, not a choice. */
export const MIN_PX = 8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps a rectangle inside the picture and at least `minW` x `minH` (fractions). */
export function clampRect(r: CropRect, minW = 0.01, minH = 0.01): CropRect {
  const w = clamp(r.w, minW, 1);
  const h = clamp(r.h, minH, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

export const isFull = (r: CropRect | null | undefined): boolean =>
  !r || (r.x <= 0.0005 && r.y <= 0.0005 && r.w >= 0.999 && r.h >= 0.999);

/** The crop follows the picture when it is turned a quarter (1 = clockwise, -1 = against). */
export function turnRect(r: CropRect, by: 1 | -1): CropRect {
  return by === 1
    ? { x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w }
    : { x: r.y, y: 1 - r.x - r.w, w: r.h, h: r.w };
}

/** The crop follows the picture when it is mirrored on the screen's x or y axis. */
export function flipRect(r: CropRect, axis: 'x' | 'y'): CropRect {
  return axis === 'x' ? { ...r, x: 1 - r.x - r.w } : { ...r, y: 1 - r.y - r.h };
}

/** Whole pixels of a crop on a W x H picture, never outside it and never empty. */
export function cropPixels(
  r: CropRect,
  W: number,
  H: number,
): { x: number; y: number; w: number; h: number } {
  const x = clamp(Math.round(r.x * W), 0, W - 1);
  const y = clamp(Math.round(r.y * H), 0, H - 1);
  const w = clamp(Math.round((r.x + r.w) * W) - x, 1, W - x);
  const h = clamp(Math.round((r.y + r.h) * H) - y, 1, H - y);
  return { x, y, w, h };
}

/**
 * The largest rectangle of the given pixel shape that fits the picture, centred: what choosing an aspect
 * starts from.
 */
export function centredRect(ratio: number | null, picW: number, picH: number): CropRect {
  if (!ratio) return { ...FULL };
  const picRatio = picW / picH;
  if (ratio > picRatio) {
    const h = picRatio / ratio;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = ratio / picRatio;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

/** Which edges a drag handle moves: n, s, e, w or two of them; 'move' drags the whole box. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';

/**
 * The rectangle after dragging `handle` by (dx, dy) fractions, starting from `start`. With a fixed pixel
 * ratio the box keeps its shape: the edge dragged most decides the size, anchored at the opposite side.
 */
export function dragRect(
  start: CropRect,
  handle: Handle,
  dx: number,
  dy: number,
  ratio: number | null,
  picW: number,
  picH: number,
): CropRect {
  const minW = Math.min(1, MIN_PX / picW);
  const minH = Math.min(1, MIN_PX / picH);
  if (handle === 'move') {
    return {
      ...start,
      x: clamp(start.x + dx, 0, 1 - start.w),
      y: clamp(start.y + dy, 0, 1 - start.h),
    };
  }
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes('w')) left = clamp(left + dx, 0, right - minW);
  if (handle.includes('e')) right = clamp(right + dx, left + minW, 1);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - minH);
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + minH, 1);
  if (!ratio) return { x: left, y: top, w: right - left, h: bottom - top };

  // In fractions, a pixel ratio r means w / h = r * picH / picW.
  const k = (ratio * picH) / picW;
  const horizontal = handle === 'e' || handle === 'w';
  const vertical = handle === 'n' || handle === 's';
  let w = right - left;
  let h = bottom - top;
  if (horizontal) h = w / k;
  else if (vertical) w = h * k;
  else if (w / k > h) h = w / k;
  else w = h * k;
  // Anchors: the side or corner opposite the handle stays where it was.
  const ax = handle.includes('w')
    ? start.x + start.w
    : handle.includes('e')
      ? start.x
      : start.x + start.w / 2;
  const ay = handle.includes('n')
    ? start.y + start.h
    : handle.includes('s')
      ? start.y
      : start.y + start.h / 2;
  // Room on the side the box grows to.
  const roomX = handle.includes('w') ? ax : handle.includes('e') ? 1 - ax : 2 * Math.min(ax, 1 - ax);
  const roomY = handle.includes('n') ? ay : handle.includes('s') ? 1 - ay : 2 * Math.min(ay, 1 - ay);
  const fit = Math.min(1, roomX / w, roomY / h);
  w *= fit;
  h *= fit;
  const x = handle.includes('w') ? ax - w : handle.includes('e') ? ax : ax - w / 2;
  const y = handle.includes('n') ? ay - h : handle.includes('s') ? ay : ay - h / 2;
  return { x, y, w, h };
}

/** Moves the box by a keyboard step, staying inside the picture. */
export function nudgeRect(r: CropRect, dx: number, dy: number): CropRect {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
}
