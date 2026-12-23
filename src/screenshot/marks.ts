import { distToSegment, normRect, type Handle, type Rect } from './geometry';

export type Tool = 'rect' | 'ellipse' | 'arrow' | 'pen' | 'hl' | 'text' | 'mosaic' | 'blur' | 'eraser';
export type MarkKind = Exclude<Tool, 'eraser'>;

/** One thing drawn on the screenshot. Points and sizes are in screen pixels. */
export interface Mark {
  kind: MarkKind;
  color: string;
  /** Line width, or font size for text. */
  size: number;
  /** x, y pairs: two corners for boxes and arrows, every point for pen and highlighter, one for text. */
  pts: number[];
  text?: string;
}

export const FONT = 'Inter, "Segoe UI", "Nirmala UI", sans-serif';

export const boxOf = (m: Mark): Rect =>
  normRect(m.pts[0]!, m.pts[1]!, m.pts[2] ?? m.pts[0]!, m.pts[3] ?? m.pts[1]!);

function path(ctx: CanvasRenderingContext2D, pts: readonly number[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
  // A single click still leaves a dot.
  if (pts.length === 2) ctx.lineTo(pts[0]! + 0.01, pts[1]!);
}

/**
 * Size of a mosaic block: big enough that text under it cannot be read back, whatever the screen
 * scaling (`k` is screen pixels per view pixel).
 */
export const mosaicBlock = (k: number): number => Math.max(8, Math.round(14 * k));

/** Hides a box for good: averages it into blocks taken from what is already drawn on `ctx`. */
function mosaic(ctx: CanvasRenderingContext2D, r: Rect, block: number): void {
  const tw = Math.max(1, Math.ceil(r.w / block));
  const th = Math.max(1, Math.ceil(r.h / block));
  const small = document.createElement('canvas');
  small.width = tw;
  small.height = th;
  const s = small.getContext('2d')!;
  s.imageSmoothingQuality = 'high';
  s.drawImage(ctx.canvas, r.x, r.y, tw * block, th * block, 0, 0, tw, th);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, tw, th, r.x, r.y, tw * block, th * block);
  ctx.restore();
  small.width = small.height = 0;
}

function blur(ctx: CanvasRenderingContext2D, r: Rect, radius: number): void {
  const pad = radius * 3;
  const src = document.createElement('canvas');
  src.width = r.w + pad * 2;
  src.height = r.h + pad * 2;
  src
    .getContext('2d')!
    .drawImage(ctx.canvas, r.x - pad, r.y - pad, src.width, src.height, 0, 0, src.width, src.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.filter = `blur(${radius}px)`;
  ctx.drawImage(src, r.x - pad, r.y - pad);
  ctx.restore();
  src.width = src.height = 0;
}

/** Draws a mark onto the picture. Mosaic and blur change the pixels already there, so they cannot be undone by anyone who gets the file. */
export function drawMark(ctx: CanvasRenderingContext2D, m: Mark, k: number): void {
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = m.color;
  ctx.lineWidth = m.size;
  ctx.lineCap = ctx.lineJoin = 'round';
  const b = boxOf(m);
  switch (m.kind) {
    case 'rect':
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      break;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'arrow': {
      const [ax, ay, bx, by] = m.pts as [number, number, number, number];
      const ang = Math.atan2(by - ay, bx - ax);
      const head = Math.min(Math.hypot(bx - ax, by - ay), Math.max(10 * k, m.size * 4));
      const baseX = bx - Math.cos(ang) * head * 0.8;
      const baseY = by - Math.sin(ang) * head * 0.8;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(baseX, baseY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx - Math.cos(ang - 0.45) * head, by - Math.sin(ang - 0.45) * head);
      ctx.lineTo(bx - Math.cos(ang + 0.45) * head, by - Math.sin(ang + 0.45) * head);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'pen':
      path(ctx, m.pts);
      ctx.stroke();
      break;
    case 'hl':
      ctx.globalAlpha = 0.4;
      ctx.globalCompositeOperation = 'multiply';
      ctx.lineCap = 'square';
      path(ctx, m.pts);
      ctx.stroke();
      break;
    case 'text': {
      ctx.font = `${m.size}px ${FONT}`;
      ctx.textBaseline = 'top';
      const lines = (m.text ?? '').split('\n');
      lines.forEach((line, i) => ctx.fillText(line, m.pts[0]!, m.pts[1]! + i * m.size * 1.25));
      break;
    }
    case 'mosaic':
      if (b.w >= 1 && b.h >= 1) mosaic(ctx, b, mosaicBlock(k));
      break;
    case 'blur':
      if (b.w >= 1 && b.h >= 1) blur(ctx, b, Math.max(6, Math.round(10 * k)));
      break;
  }
  ctx.restore();
}

/** Box around a text mark, measured with the font it is drawn in. */
export function textBox(ctx: CanvasRenderingContext2D, m: Mark): Rect {
  ctx.save();
  ctx.font = `${m.size}px ${FONT}`;
  const lines = (m.text ?? '').split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
  ctx.restore();
  return { x: m.pts[0]!, y: m.pts[1]!, w, h: lines.length * m.size * 1.25 };
}

/** Whether the eraser at (x, y) touches the mark; `tol` is the extra reach in screen pixels. */
export function hitMark(m: Mark, x: number, y: number, tol: number, ctx?: CanvasRenderingContext2D): boolean {
  const reach = m.size / 2 + tol;
  const b = boxOf(m);
  switch (m.kind) {
    case 'rect': {
      const inOuter =
        x >= b.x - reach && x <= b.x + b.w + reach && y >= b.y - reach && y <= b.y + b.h + reach;
      const inInner = x > b.x + reach && x < b.x + b.w - reach && y > b.y + reach && y < b.y + b.h - reach;
      return inOuter && !inInner;
    }
    case 'ellipse': {
      const rx = b.w / 2;
      const ry = b.h / 2;
      if (rx < 1 || ry < 1) return false;
      const d = Math.hypot((x - b.x - rx) / rx, (y - b.y - ry) / ry);
      return Math.abs(d - 1) * Math.min(rx, ry) <= reach;
    }
    case 'arrow':
      return distToSegment(x, y, m.pts[0]!, m.pts[1]!, m.pts[2]!, m.pts[3]!) <= reach;
    case 'pen':
    case 'hl':
      for (let i = 0; i + 1 < m.pts.length; i += 2) {
        const bx = m.pts[i + 2] ?? m.pts[i]!;
        const by = m.pts[i + 3] ?? m.pts[i + 1]!;
        if (distToSegment(x, y, m.pts[i]!, m.pts[i + 1]!, bx, by) <= reach) return true;
      }
      return false;
    case 'text': {
      const t = ctx ? textBox(ctx, m) : { x: m.pts[0]!, y: m.pts[1]!, w: m.size, h: m.size };
      return x >= t.x - tol && x <= t.x + t.w + tol && y >= t.y - tol && y <= t.y + t.h + tol;
    }
    case 'mosaic':
    case 'blur':
      return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  }
}

/** Grips of a selected mark: box handles, `move`, or the two ends of an arrow (`a` start, `b` tip). */
export type MarkHandle = Handle | 'a' | 'b';

/** Marks drawn as a box: resized by eight handles. */
const BOXED: ReadonlySet<MarkKind> = new Set(['rect', 'ellipse', 'mosaic', 'blur']);

/** Smallest and largest text after scaling, in screen pixels. */
export const TEXT_MIN = 8;
export const TEXT_MAX = 400;

/** Bounds of any mark. Text needs `ctx` to measure; without it a rough box is used. */
export function markBox(m: Mark, ctx?: CanvasRenderingContext2D): Rect {
  if (m.kind === 'text') {
    if (ctx) return textBox(ctx, m);
    const lines = (m.text ?? '').split('\n').length;
    return { x: m.pts[0]!, y: m.pts[1]!, w: m.size, h: lines * m.size * 1.25 };
  }
  if (m.kind === 'pen' || m.kind === 'hl') {
    const xs = m.pts.filter((_, i) => i % 2 === 0);
    const ys = m.pts.filter((_, i) => i % 2 === 1);
    return normRect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  }
  return boxOf(m);
}

/** The eight box handles and where they sit. */
export function boxHandles(b: Rect): [Handle, number, number][] {
  const r = b.x + b.w;
  const bt = b.y + b.h;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return [
    ['nw', b.x, b.y],
    ['n', cx, b.y],
    ['ne', r, b.y],
    ['w', b.x, cy],
    ['e', r, cy],
    ['sw', b.x, bt],
    ['s', cx, bt],
    ['se', r, bt],
  ];
}

const near = (x: number, y: number, hx: number, hy: number, tol: number) => Math.hypot(x - hx, y - hy) <= tol;

/**
 * The grip of a selected mark under (x, y): a resize handle, an arrow end, or `move` anywhere on the mark;
 * null when the point misses it.
 */
export function markHandleAt(
  m: Mark,
  x: number,
  y: number,
  tol: number,
  ctx?: CanvasRenderingContext2D,
): MarkHandle | null {
  if (BOXED.has(m.kind)) {
    for (const [h, hx, hy] of boxHandles(boxOf(m))) if (near(x, y, hx, hy, tol)) return h;
  } else if (m.kind === 'arrow') {
    if (near(x, y, m.pts[2]!, m.pts[3]!, tol)) return 'b';
    if (near(x, y, m.pts[0]!, m.pts[1]!, tol)) return 'a';
  } else if (m.kind === 'text') {
    const b = markBox(m, ctx);
    if (near(x, y, b.x + b.w, b.y + b.h, tol)) return 'se';
  }
  return hitMark(m, x, y, tol, ctx) ? 'move' : null;
}

/** The front-most mark under (x, y), or null. Boxes and circles are hit on their outline only. */
export function pickMark(
  marks: readonly Mark[],
  x: number,
  y: number,
  tol: number,
  ctx?: CanvasRenderingContext2D,
): number | null {
  for (let i = marks.length - 1; i >= 0; i--) if (hitMark(marks[i]!, x, y, tol, ctx)) return i;
  return null;
}

export function moveMark(m: Mark, dx: number, dy: number): Mark {
  return { ...m, pts: m.pts.map((v, i) => v + (i % 2 === 0 ? dx : dy)) };
}

/**
 * The mark after dragging one of its grips by (dx, dy) from where it started. Boxes flip past the opposite
 * edge; text scales its font with the corner; pen and highlighter only move.
 */
export function resizeMark(
  start: Mark,
  h: MarkHandle,
  dx: number,
  dy: number,
  ctx?: CanvasRenderingContext2D,
): Mark {
  if (h === 'move') return moveMark(start, dx, dy);
  const p = [...start.pts];
  if (start.kind === 'arrow') {
    const i = h === 'a' ? 0 : h === 'b' ? 2 : -1;
    if (i < 0) return start;
    p[i] = p[i]! + dx;
    p[i + 1] = p[i + 1]! + dy;
    return { ...start, pts: p };
  }
  if (start.kind === 'text') {
    if (h !== 'se') return start;
    const b = markBox(start, ctx);
    const scale = Math.max((b.w + dx) / Math.max(b.w, 1), (b.h + dy) / Math.max(b.h, 1));
    const size = Math.min(TEXT_MAX, Math.max(TEXT_MIN, start.size * scale));
    return { ...start, size };
  }
  if (!BOXED.has(start.kind) || h === 'a' || h === 'b') return start;
  const b = boxOf(start);
  let x1 = b.x;
  let y1 = b.y;
  let x2 = b.x + b.w;
  let y2 = b.y + b.h;
  if (h.includes('w')) x1 += dx;
  if (h.includes('e')) x2 += dx;
  if (h.includes('n')) y1 += dy;
  if (h.includes('s')) y2 += dy;
  const r = normRect(x1, y1, x2, y2);
  return { ...start, pts: [r.x, r.y, r.x + r.w, r.y + r.h] };
}
