/** Selection and layout maths for the screenshot editor. All rectangles are in screen (image) pixels. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';

export function normRect(ax: number, ay: number, bx: number, by: number): Rect {
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

/** Keeps a rectangle on the screen, at least 1 pixel, on whole pixels. */
export function clampRect(r: Rect, W: number, H: number): Rect {
  const x = Math.max(0, Math.min(W - 1, Math.round(r.x)));
  const y = Math.max(0, Math.min(H - 1, Math.round(r.y)));
  const w = Math.max(1, Math.min(W - x, Math.round(r.w)));
  const h = Math.max(1, Math.min(H - y, Math.round(r.h)));
  return { x, y, w, h };
}

export const contains = (r: Rect, x: number, y: number): boolean =>
  x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h;

/** Which edge or corner of the selection is under the pointer (`tol` pixels either side); inside is "move". */
export function handleAt(r: Rect, x: number, y: number, tol: number): Handle | null {
  const nearL = Math.abs(x - r.x) <= tol;
  const nearR = Math.abs(x - (r.x + r.w)) <= tol;
  const nearT = Math.abs(y - r.y) <= tol;
  const nearB = Math.abs(y - (r.y + r.h)) <= tol;
  const inX = x >= r.x - tol && x <= r.x + r.w + tol;
  const inY = y >= r.y - tol && y <= r.y + r.h + tol;
  if (nearT && nearL) return 'nw';
  if (nearT && nearR) return 'ne';
  if (nearB && nearL) return 'sw';
  if (nearB && nearR) return 'se';
  if (nearT && inX) return 'n';
  if (nearB && inX) return 's';
  if (nearL && inY) return 'w';
  if (nearR && inY) return 'e';
  return contains(r, x, y) ? 'move' : null;
}

/** The selection after dragging a handle by (dx, dy); dragging past the opposite edge flips it. */
export function resizeRect(start: Rect, h: Handle, dx: number, dy: number, W: number, H: number): Rect {
  if (h === 'move') {
    const x = Math.max(0, Math.min(W - start.w, start.x + dx));
    const y = Math.max(0, Math.min(H - start.h, start.y + dy));
    return { x: Math.round(x), y: Math.round(y), w: start.w, h: start.h };
  }
  let x1 = start.x;
  let y1 = start.y;
  let x2 = start.x + start.w;
  let y2 = start.y + start.h;
  if (h.includes('w')) x1 += dx;
  if (h.includes('e')) x2 += dx;
  if (h.includes('n')) y1 += dy;
  if (h.includes('s')) y2 += dy;
  const r = normRect(
    Math.max(0, Math.min(W, x1)),
    Math.max(0, Math.min(H, y1)),
    Math.max(0, Math.min(W, x2)),
    Math.max(0, Math.min(H, y2)),
  );
  return clampRect(r, W, H);
}

/** The front-most window frame under the point (frames come front to back). */
export function windowAt(windows: readonly Rect[], x: number, y: number): Rect | null {
  return windows.find((r) => contains(r, x, y)) ?? null;
}

/**
 * Where the toolbar goes, in view pixels: under the selection's right edge, else above it, else inside
 * its bottom; always fully on screen.
 */
export function placeBar(
  sel: Rect,
  barW: number,
  barH: number,
  viewW: number,
  viewH: number,
  gap = 8,
): { x: number; y: number } {
  const x = Math.max(gap, Math.min(viewW - barW - gap, sel.x + sel.w - barW));
  let y = sel.y + sel.h + gap;
  if (y + barH > viewH - gap) y = sel.y - barH - gap;
  if (y < gap) y = Math.min(viewH - barH - gap, sel.y + sel.h - barH - gap);
  return { x, y: Math.max(gap, y) };
}

/** Where a toolbar the user dragged goes: where they put it, but never off the screen. */
export function clampBar(
  at: { x: number; y: number },
  barW: number,
  barH: number,
  viewW: number,
  viewH: number,
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(viewW - barW, at.x)),
    y: Math.max(0, Math.min(viewH - barH, at.y)),
  };
}

/** Top of the colour and size row: on the preferred side of the toolbar, else the other if only that fits. */
export function placeOptions(
  barY: number,
  barH: number,
  optsH: number,
  viewH: number,
  preferBelow: boolean,
  gap = 6,
): number {
  const above = barY - optsH - gap;
  const below = barY + barH + gap;
  const fitsBelow = below + optsH <= viewH;
  if (preferBelow) return fitsBelow || above < 0 ? below : above;
  return above >= 0 || !fitsBelow ? above : below;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "Screenshot 2026-12-18 143005.png": sorts by time and has no characters Windows refuses. */
export function shotName(d: Date): string {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `Screenshot ${date} ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
}

export interface ShotPicture {
  width: number;
  height: number;
  dpi: number;
  windows: Rect[];
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

/** Reads what the app sends: width, height, dpi, window count (u32 each), windows (i32 x4), RGBA. */
export function parsePicture(buf: ArrayBuffer): ShotPicture {
  if (buf.byteLength < 16) throw new Error('The screen picture is empty');
  const v = new DataView(buf);
  const width = v.getUint32(0, true);
  const height = v.getUint32(4, true);
  const dpi = v.getUint32(8, true) || 96;
  const count = v.getUint32(12, true);
  const start = 16 + count * 16;
  if (!width || !height || buf.byteLength !== start + width * height * 4) {
    throw new Error('The screen picture is damaged');
  }
  const windows: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const at = 16 + i * 16;
    windows.push({
      x: v.getInt32(at, true),
      y: v.getInt32(at + 4, true),
      w: v.getInt32(at + 8, true),
      h: v.getInt32(at + 12, true),
    });
  }
  return { width, height, dpi, windows, rgba: new Uint8ClampedArray(buf, start) };
}

/** Shortest distance from a point to a line segment. */
export function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
