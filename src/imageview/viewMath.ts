/** Where the image sits: zoom, and the image centre's offset from the stage centre in CSS pixels. */
export interface View {
  scale: number;
  x: number;
  y: number;
}

export const MAX_SCALE = 32;
export const MIN_SCALE = 0.01;

/** The image's size on screen at scale 1 after a quarter-turn rotation. */
export function turned(w: number, h: number, quarterTurns: number): [number, number] {
  return quarterTurns % 2 ? [h, w] : [w, h];
}

/**
 * The scale that shows the whole image in the stage, leaving `pad` pixels around it. Small images are not
 * enlarged unless `enlarge` is set: a 32 px icon blown up to fill the window looks broken, not fitted.
 */
export function fitScale(
  w: number,
  h: number,
  quarterTurns: number,
  stageW: number,
  stageH: number,
  pad = 24,
  enlarge = false,
): number {
  const [tw, th] = turned(w, h, quarterTurns);
  if (!(tw > 0 && th > 0)) return 1;
  const s = Math.min((stageW - pad * 2) / tw, (stageH - pad * 2) / th);
  const fitted = Math.max(MIN_SCALE, Number.isFinite(s) && s > 0 ? s : MIN_SCALE);
  return enlarge ? Math.min(fitted, MAX_SCALE) : Math.min(1, fitted);
}

export const clampScale = (s: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Changes the zoom while keeping the image point under (px, py) in place; px/py relative to the stage centre. */
export function zoomAt(v: View, scale: number, px: number, py: number): View {
  const s = clampScale(scale);
  const k = s / v.scale;
  return { scale: s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/**
 * Keeps the image from being dragged out of sight: a side smaller than the stage is centred, a larger one
 * can be moved only until its edge reaches the stage edge.
 */
export function clampPan(
  v: View,
  w: number,
  h: number,
  quarterTurns: number,
  stageW: number,
  stageH: number,
): View {
  const [tw, th] = turned(w, h, quarterTurns);
  const limit = (size: number, stage: number, at: number) => {
    const room = (size * v.scale - stage) / 2;
    return room <= 0 ? 0 : Math.max(-room, Math.min(room, at));
  };
  return { scale: v.scale, x: limit(tw, stageW, v.x), y: limit(th, stageH, v.y) };
}

const STEPS = [0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

/** The next zoom step up (dir 1) or down (dir -1) from `s`. */
export function stepScale(s: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((x) => x > s * 1.001) ?? MAX_SCALE;
  return [...STEPS].reverse().find((x) => x < s / 1.001) ?? MIN_SCALE;
}

/** Wheel and pinch zoom factor for a wheel delta in pixels: smooth, and the same both ways. */
export const wheelFactor = (deltaY: number): number =>
  Math.exp(-Math.max(-300, Math.min(300, deltaY)) * 0.0015);

/** Index after a move of `by`, wrapping around the set (a slideshow loops; arrows wrap too). */
export const wrapIndex = (i: number, by: number, n: number): number =>
  n <= 0 ? 0 : (((i + by) % n) + n) % n;
