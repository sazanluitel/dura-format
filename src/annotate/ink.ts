import { S, isDrawTool, type Point, type Stroke } from '../state';
import { snapLine } from '../geometry';
import { commit } from '../actions';

/** Draws one stroke at k pixels per point. `zoom` is the screen zoom, which sets the arrow-head size. */
export function drawStroke(ctx: CanvasRenderingContext2D, st: Stroke, k: number, zoom: number): void {
  const P: Point[] = st.pts.map(([x, y]) => [x * k, y * k]);
  const a = P[0];
  const b = P[P.length - 1];
  if (!a || !b) return;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = st.w * k;
  ctx.strokeStyle = st.c;
  if (st.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000';
  }
  if (st.tool === 'hl') ctx.globalAlpha = 0.35;
  ctx.beginPath();
  if (st.tool === 'rect') {
    ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
  } else if (st.tool === 'line' || st.tool === 'arrow') {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    if (st.tool === 'arrow' && (a[0] !== b[0] || a[1] !== b[1])) {
      const g = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const L = Math.max((10 * k) / zoom, st.w * k * 4);
      ctx.moveTo(b[0] - L * Math.cos(g - 0.45), b[1] - L * Math.sin(g - 0.45));
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(b[0] - L * Math.cos(g + 0.45), b[1] - L * Math.sin(g + 0.45));
    }
  } else {
    ctx.moveTo(a[0], a[1]);
    if (P.length === 1) ctx.lineTo(a[0] + 0.01, a[1]);
    for (let i = 1; i < P.length - 1; i++) {
      const p = P[i]!;
      const n = P[i + 1]!;
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
    }
    if (P.length > 1) ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  ctx.restore();
}

export function paintInk(ctx: CanvasRenderingContext2D, p: number, k: number): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const st of S.strokes) if (st.p === p) drawStroke(ctx, st, k, S.scale);
  if (S.cur && S.cur.p === p) drawStroke(ctx, S.cur, k, S.scale);
}

export function paintPage(p: number): void {
  const ink = document.querySelector<HTMLCanvasElement>(`.pg[data-i="${p}"] .ink`);
  const ctx = ink?.getContext('2d');
  if (ctx) paintInk(ctx, p, S.scale * (window.devicePixelRatio || 1));
}

export function paintAll(): void {
  S.pord.forEach(paintPage);
}

/** Pointer drawing on a page's ink layer. `toPage` converts a pointer event to page points. */
export function bindInk(ink: HTMLCanvasElement, pi: number, toPage: (e: PointerEvent) => Point): void {
  let raf = 0;
  ink.onpointerdown = (e) => {
    const tool = S.tool;
    if (!isDrawTool(tool) || e.button !== 0) return;
    e.preventDefault();
    ink.setPointerCapture(e.pointerId);
    const shape = tool === 'line' || tool === 'arrow' || tool === 'rect';
    const p0 = toPage(e);
    const cur: Stroke = { p: pi, tool, c: S.color, w: S.sz[tool], pts: [p0] };
    S.cur = cur;
    ink.onpointermove = (m) => {
      if (shape) {
        const q = toPage(m);
        cur.pts = [p0, m.shiftKey && tool !== 'rect' ? snapLine(p0, q) : q];
      } else {
        const evs = m.getCoalescedEvents ? m.getCoalescedEvents() : [];
        for (const ev of evs.length ? evs : [m]) cur.pts.push(toPage(ev));
      }
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          paintPage(pi);
        });
    };
    ink.onpointerup = ink.onpointercancel = () => {
      ink.onpointermove = ink.onpointerup = ink.onpointercancel = null;
      if (S.cur) {
        S.cur.pts = S.cur.pts.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);
        S.strokes.push(S.cur);
        S.cur = null;
        paintPage(pi);
        commit();
      }
    };
  };
}
