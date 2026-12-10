import type { Point, Unit } from './state';

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export const mmToPt = (mm: number): number => (mm * 72) / 25.4;

export const unitFactor = (u: Unit): number => (u === 'cm' ? 10 : 1);

/** Millimetres shown in the current unit: 1 decimal for mm, 2 for cm. */
export const toDisplayUnit = (mm: number, u: Unit): number =>
  +(mm / unitFactor(u)).toFixed(u === 'cm' ? 2 : 1);

export const fromDisplayUnit = (v: number, u: Unit): number => v * unitFactor(u);

/** Normalises an angle in degrees to the range [-180, 180). */
export const normalizeAngle = (deg: number): number => (((deg % 360) + 540) % 360) - 180;

/** Normalises a page rotation to 0, 90, 180 or 270. */
export const normalizePageRotation = (deg: number): number => ((deg % 360) + 360) % 360;

/** Point mapping when a page of height H (before rotating) is turned 90° clockwise. */
export const rotatePointCW = (x: number, y: number, H: number): Point => [H - y, x];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

/** Moves an item with its page when the page turns 90° clockwise: the centre follows the paper, rotation gains 90°. */
export function rotateBoxWithPage(b: Box, H: number): Box {
  const [cx, cy] = rotatePointCW(b.x + b.w / 2, b.y + b.h / 2, H);
  return { x: cx - b.w / 2, y: cy - b.h / 2, w: b.w, h: b.h, r: normalizeAngle(b.r + 90) };
}

/**
 * Angle while dragging the rotate handle. Snaps to 0/90/180/270 within 3° (half-degree steps otherwise);
 * with Shift snaps to 15° steps.
 */
export function snapRotation(raw: number, shift: boolean): number {
  let ang = shift ? Math.round(raw / 15) * 15 : Math.round(raw * 2) / 2;
  if (!shift) for (const s of [0, 90, 180, 270, 360, -90]) if (Math.abs(ang - s) < 3) ang = s;
  return ang;
}

/** Snaps the end point of a line or arrow to 15° steps around p0, keeping its length. */
export function snapLine(p0: Point, q: Point): Point {
  const dx = q[0] - p0[0];
  const dy = q[1] - p0[1];
  const step = Math.PI / 12;
  const g = Math.round(Math.atan2(dy, dx) / step) * step;
  const L = Math.hypot(dx, dy);
  return [p0[0] + L * Math.cos(g), p0[1] + L * Math.sin(g)];
}

/**
 * Resizes a (possibly rotated) box by dragging corner (sx, sy) ∈ {-1, 1}² by (dx, dy) screen points.
 * The opposite corner stays fixed. keepRatio keeps the original proportions.
 */
export function resizeFromCorner(
  b: Box,
  sx: number,
  sy: number,
  dx: number,
  dy: number,
  keepRatio: boolean,
  minSize = 6,
): { x: number; y: number; w: number; h: number } {
  const t = (b.r * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;
  const ratio = b.w / b.h;
  let nw = Math.max(minSize, b.w + sx * lx);
  let nh = Math.max(minSize, b.h + sy * ly);
  if (keepRatio) {
    if (nw / ratio > nh) nh = nw / ratio;
    else nw = nh * ratio;
  }
  const cx0 = b.x + b.w / 2;
  const cy0 = b.y + b.h / 2;
  const ox = (sx * (nw - b.w)) / 2;
  const oy = (sy * (nh - b.h)) / 2;
  return { x: cx0 + ox * c - oy * s - nw / 2, y: cy0 + ox * s + oy * c - nh / 2, w: nw, h: nh };
}

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Maps a point on the displayed page (top-left origin, points) to PDF user space. R is the total page rotation. */
export function displayToUser(R: number, cb: CropBox, dx: number, dy: number): Point {
  switch (normalizePageRotation(R)) {
    case 90:
      return [cb.x + dy, cb.y + dx];
    case 180:
      return [cb.x + cb.width - dx, cb.y + dy];
    case 270:
      return [cb.x + cb.width - dy, cb.y + cb.height - dx];
    default:
      return [cb.x + dx, cb.y + cb.height - dy];
  }
}

export interface DrawImageParams {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
}

/**
 * pdf-lib's drawImage rotates counter-clockwise around the image's bottom-left corner.
 * Given an item box on the displayed page with clockwise rotation r, returns the drawImage options
 * that put the image's centre where it was on screen.
 */
export function imageDrawParams(
  R: number,
  cb: CropBox,
  X: number,
  Y: number,
  w: number,
  h: number,
  r: number,
): DrawImageParams {
  const [cx, cy] = displayToUser(R, cb, X + w / 2, Y + h / 2);
  const th = normalizePageRotation(R) - (r || 0);
  const t = (th * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return {
    x: cx - (w / 2) * c + (h / 2) * s,
    y: cy - (w / 2) * s - (h / 2) * c,
    width: w,
    height: h,
    rotate: th,
  };
}

/** Default library size: 40 mm on the long side, proportional. */
export function defaultAssetSize(ratio: number): { w: number; h: number } {
  const L = 40;
  return ratio >= 1 ? { w: L, h: +(L / ratio).toFixed(1) } : { w: +(L * ratio).toFixed(1), h: L };
}

/** Size of the small preview in the size panel (fits 64 × 40 px). */
export function fitPreview(w: number | null, h: number | null): [number, number] {
  const bw = 64;
  const bh = 40;
  const r = (w || 1) / (h || 1);
  return r > bw / bh ? [bw, bw / r] : [bh * r, bh];
}
