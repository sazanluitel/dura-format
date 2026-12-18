import { bridge, type ShotBridge } from './bridge';
import {
  clampRect,
  contains,
  handleAt,
  normRect,
  parsePicture,
  placeBar,
  resizeRect,
  shotName,
  windowAt,
  type Handle,
  type Rect,
} from './geometry';
import { drawMark, hitMark, type Mark, type MarkKind, type Tool } from './marks';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const ACCENT = '#2563eb';
const COLORS = ['#e53935', '#fdd835', '#43a047', '#1e88e5', '#ffffff', '#111111'];
/** Line widths, highlighter widths and text sizes in view pixels, for Thin / Medium / Thick. */
const SIZES: Record<'line' | 'hl' | 'text', number[]> = {
  line: [2, 4, 7],
  hl: [12, 20, 30],
  text: [16, 22, 32],
};
const TOOL_KEYS: Record<string, Tool> = {
  r: 'rect',
  o: 'ellipse',
  a: 'arrow',
  p: 'pen',
  h: 'hl',
  t: 'text',
  m: 'mosaic',
  b: 'blur',
  e: 'eraser',
};

let api: ShotBridge;
/** The captured screen, untouched. */
const original = document.createElement('canvas');
/** The screen with every finished mark drawn in. */
const committed = document.createElement('canvas');
const shot = $<HTMLCanvasElement>('shot');
const ui = $<HTMLCanvasElement>('ui');
let W = 0;
let H = 0;
/** Screen pixels per view pixel (the monitor's scaling). */
let k = 1;
let windows: Rect[] = [];
let readCtx: CanvasRenderingContext2D;

let phase: 'pick' | 'edit' = 'pick';
let sel: Rect | null = null;
let hover: Rect | null = null;
let tool: Tool | null = null;
let color = COLORS[0]!;
let sizeIndex = 1;
let marks: Mark[] = [];
const undoStack: Mark[][] = [];
const redoStack: Mark[][] = [];
let pointer: { x: number; y: number } | null = null;
let busy = false;

type Drag =
  | { type: 'select'; x: number; y: number; moved: boolean }
  | { type: 'resize'; handle: Handle; start: Rect; x: number; y: number }
  | { type: 'draw'; mark: Mark };
let drag: Drag | null = null;
let textAt: { x: number; y: number; size: number; color: string } | null = null;

const toImage = (e: { clientX: number; clientY: number }) => ({ x: e.clientX * k, y: e.clientY * k });
const viewRect = (r: Rect): Rect => ({ x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k });

function sizeFor(t: MarkKind): number {
  const table = t === 'hl' ? SIZES.hl : t === 'text' ? SIZES.text : SIZES.line;
  return table[sizeIndex]! * k;
}

function message(text: string): void {
  const m = $('msg');
  m.textContent = text;
  m.hidden = false;
  setTimeout(() => (m.hidden = true), 3000);
}

function rebuild(): void {
  const ctx = committed.getContext('2d')!;
  ctx.drawImage(original, 0, 0);
  for (const m of marks) drawMark(ctx, m, k);
  paintShot();
}

/** The screen as it will be saved, plus the mark being drawn right now. */
function paintShot(): void {
  const ctx = shot.getContext('2d')!;
  ctx.drawImage(committed, 0, 0);
  if (drag?.type === 'draw') drawMark(ctx, drag.mark, k);
}

let uiQueued = false;
function paintUiSoon(): void {
  if (uiQueued) return;
  uiQueued = true;
  requestAnimationFrame(() => {
    uiQueued = false;
    paintUi();
  });
}

function paintUi(): void {
  const dpr = window.devicePixelRatio || 1;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (ui.width !== Math.round(vw * dpr) || ui.height !== Math.round(vh * dpr)) {
    ui.width = Math.round(vw * dpr);
    ui.height = Math.round(vh * dpr);
  }
  const ctx = ui.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, vw, vh);
  const area = sel ?? (phase === 'pick' && !drag ? hover : null);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.rect(0, 0, vw, vh);
  if (area) {
    const v = viewRect(area);
    ctx.rect(v.x + v.w, v.y, -v.w, v.h);
  }
  ctx.fill('evenodd');
  if (area) {
    const v = viewRect(area);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = sel ? 1.5 : 3;
    ctx.strokeRect(v.x, v.y, v.w, v.h);
    label(ctx, `${area.w} × ${area.h}`, v.x, v.y);
    if (sel && phase === 'edit' && !tool) handles(ctx, v);
  }
  const showLoupe = pointer && (phase === 'pick' || drag?.type === 'select' || drag?.type === 'resize');
  if (showLoupe) loupe(ctx, pointer!.x, pointer!.y, vw, vh);
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.font = '12px Inter, "Segoe UI", sans-serif';
  const w = ctx.measureText(text).width + 12;
  const ly = y >= 26 ? y - 26 : y + 6;
  ctx.fillStyle = 'rgba(17, 17, 17, 0.8)';
  ctx.beginPath();
  ctx.roundRect(x, ly, w, 20, 4);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 6, ly + 10);
}

function handles(ctx: CanvasRenderingContext2D, v: Rect): void {
  const pts = [
    [v.x, v.y],
    [v.x + v.w / 2, v.y],
    [v.x + v.w, v.y],
    [v.x, v.y + v.h / 2],
    [v.x + v.w, v.y + v.h / 2],
    [v.x, v.y + v.h],
    [v.x + v.w / 2, v.y + v.h],
    [v.x + v.w, v.y + v.h],
  ];
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1.5;
  for (const [x, y] of pts) {
    ctx.beginPath();
    ctx.arc(x!, y!, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

/** Zoomed pixels around the pointer, with its position and colour, for exact edges. */
function loupe(ctx: CanvasRenderingContext2D, px: number, py: number, vw: number, vh: number): void {
  const size = 112;
  const cells = 15;
  const ix = Math.round(px * k);
  const iy = Math.round(py * k);
  let x = px + 18;
  let y = py + 18;
  if (x + size > vw) x = px - size - 18;
  if (y + size + 40 > vh) y = py - size - 58;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#000';
  ctx.fillRect(x, y, size, size + 40);
  const half = Math.floor(cells / 2);
  ctx.drawImage(original, ix - half, iy - half, cells, cells, x, y, size, size);
  const cell = size / cells;
  ctx.strokeStyle = 'rgba(37, 99, 235, 0.8)';
  ctx.lineWidth = cell;
  ctx.beginPath();
  ctx.moveTo(x, y + size / 2);
  ctx.lineTo(x + size, y + size / 2);
  ctx.moveTo(x + size / 2, y);
  ctx.lineTo(x + size / 2, y + size);
  ctx.globalAlpha = 0.35;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size + 39);
  const [r, g, b] = readCtx.getImageData(
    Math.min(W - 1, Math.max(0, ix)),
    Math.min(H - 1, Math.max(0, iy)),
    1,
    1,
  ).data;
  const hex = `#${[r, g, b]
    .map((c) => c!.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
  ctx.font = '11px Inter, "Segoe UI", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${ix}, ${iy}`, x + 8, y + size + 12);
  ctx.fillText(hex, x + 8, y + size + 28);
  ctx.fillStyle = hex;
  ctx.fillRect(x + size - 24, y + size + 22, 14, 12);
  ctx.restore();
}

function placeToolbar(): void {
  const bar = $('bar');
  const opts = $('opts');
  bar.hidden = !(sel && phase === 'edit');
  if (bar.hidden) {
    opts.hidden = true;
    return;
  }
  const v = viewRect(sel!);
  const p = placeBar(v, bar.offsetWidth, bar.offsetHeight, window.innerWidth, window.innerHeight);
  bar.style.left = `${p.x}px`;
  bar.style.top = `${p.y}px`;
  // Mosaic and blur have one fixed strength and no colour; the eraser has neither.
  const styled = tool !== null && tool !== 'eraser' && tool !== 'mosaic' && tool !== 'blur';
  opts.hidden = !styled;
  if (styled) {
    const below = p.y >= v.y + v.h;
    opts.style.left = `${p.x}px`;
    opts.style.top = below ? `${p.y + bar.offsetHeight + 6}px` : `${p.y - opts.offsetHeight - 6}px`;
  }
}

function syncButtons(): void {
  document.querySelectorAll<HTMLElement>('#bar [data-tool]').forEach((b) => {
    const on = b.dataset.tool === tool;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  document
    .querySelectorAll<HTMLElement>('#colors button')
    .forEach((b) => b.classList.toggle('on', b.dataset.color === color));
  document
    .querySelectorAll<HTMLElement>('#sizes button')
    .forEach((b) => b.classList.toggle('on', Number(b.dataset.size) === sizeIndex));
  $<HTMLButtonElement>('undo').disabled = !undoStack.length;
  $<HTMLButtonElement>('redo').disabled = !redoStack.length;
  ui.style.cursor = cursorFor(pointer);
  placeToolbar();
}

const HANDLE_CURSORS: Record<Handle, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  move: 'move',
};

function cursorFor(p: { x: number; y: number } | null): string {
  if (phase === 'pick' || !sel || !p) return 'crosshair';
  if (tool === 'text') return 'text';
  if (tool === 'eraser') return 'pointer';
  if (tool) return 'crosshair';
  const h = handleAt(viewRect(sel), p.x, p.y, 6);
  return h ? HANDLE_CURSORS[h] : marks.length ? 'default' : 'crosshair';
}

function setTool(t: Tool | null): void {
  commitText();
  tool = tool === t ? null : t;
  syncButtons();
  paintUiSoon();
}

function change(next: Mark[]): void {
  undoStack.push(marks);
  redoStack.length = 0;
  marks = next;
  syncButtons();
}

function undo(): void {
  commitText();
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(marks);
  marks = prev;
  rebuild();
  syncButtons();
}

function redo(): void {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(marks);
  marks = next;
  rebuild();
  syncButtons();
}

function addMark(m: Mark): void {
  change([...marks, m]);
  drawMark(committed.getContext('2d')!, m, k);
  paintShot();
}

function startText(x: number, y: number): void {
  const size = sizeFor('text');
  textAt = { x, y, size, color };
  const t = $<HTMLTextAreaElement>('txt');
  t.value = '';
  t.style.left = `${x / k}px`;
  t.style.top = `${y / k}px`;
  t.style.fontSize = `${size / k}px`;
  t.style.color = color;
  t.style.width = '40px';
  t.style.height = `${(size / k) * 1.3}px`;
  t.hidden = false;
  t.focus();
}

function fitText(): void {
  const t = $<HTMLTextAreaElement>('txt');
  t.style.width = '0px';
  t.style.width = `${Math.max(40, t.scrollWidth + 4)}px`;
  t.style.height = '0px';
  t.style.height = `${t.scrollHeight}px`;
}

function commitText(): void {
  const t = $<HTMLTextAreaElement>('txt');
  if (!textAt || t.hidden) return;
  const text = t.value.replace(/\s+$/, '');
  const at = textAt;
  textAt = null;
  t.hidden = true;
  if (text) addMark({ kind: 'text', color: at.color, size: at.size, pts: [at.x, at.y], text });
}

function cancelText(): void {
  textAt = null;
  $('txt').hidden = true;
}

function selectArea(r: Rect): void {
  sel = clampRect(r, W, H);
  phase = 'edit';
  hover = null;
  syncButtons();
  paintUiSoon();
}

function backToPick(): void {
  commitText();
  sel = null;
  phase = 'pick';
  tool = null;
  syncButtons();
  paintUiSoon();
}

function onDown(e: PointerEvent): void {
  if (busy || e.button !== 0) return;
  // Otherwise the click moves focus to the page and the text box just opened would close at once.
  e.preventDefault();
  commitText();
  const p = toImage(e);
  ui.setPointerCapture(e.pointerId);
  if (phase === 'pick') {
    drag = { type: 'select', x: p.x, y: p.y, moved: false };
    return;
  }
  if (!sel) return;
  if (tool === 'text') {
    if (contains(sel, p.x, p.y)) startText(p.x, p.y);
    return;
  }
  if (tool === 'eraser') {
    const ctx = committed.getContext('2d')!;
    for (let i = marks.length - 1; i >= 0; i--) {
      if (hitMark(marks[i]!, p.x, p.y, 6 * k, ctx)) {
        change(marks.filter((_, j) => j !== i));
        rebuild();
        return;
      }
    }
    return;
  }
  if (tool) {
    const kind = tool;
    drag = { type: 'draw', mark: { kind, color, size: sizeFor(kind), pts: [p.x, p.y, p.x, p.y] } };
    if (kind === 'pen' || kind === 'hl') drag.mark.pts = [p.x, p.y];
    paintShot();
    return;
  }
  const h = handleAt(sel, p.x, p.y, 6 * k);
  if (h) drag = { type: 'resize', handle: h, start: sel, x: p.x, y: p.y };
  // Outside the selection with nothing drawn yet: start again.
  else if (!marks.length) {
    sel = null;
    phase = 'pick';
    syncButtons();
    drag = { type: 'select', x: p.x, y: p.y, moved: false };
  }
}

function onMove(e: PointerEvent): void {
  pointer = { x: e.clientX, y: e.clientY };
  const p = toImage(e);
  if (!drag) {
    if (phase === 'pick') hover = windowAt(windows, p.x, p.y) ?? { x: 0, y: 0, w: W, h: H };
    ui.style.cursor = cursorFor(pointer);
    paintUiSoon();
    return;
  }
  if (drag.type === 'select') {
    if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < 4 * k) return;
    drag.moved = true;
    sel = clampRect(normRect(drag.x, drag.y, p.x, p.y), W, H);
  } else if (drag.type === 'resize') {
    sel = resizeRect(drag.start, drag.handle, p.x - drag.x, p.y - drag.y, W, H);
    placeToolbar();
  } else {
    const m = drag.mark;
    if (m.kind === 'pen' || m.kind === 'hl') {
      const lx = m.pts[m.pts.length - 2]!;
      const ly = m.pts[m.pts.length - 1]!;
      if (Math.hypot(p.x - lx, p.y - ly) >= k) m.pts.push(p.x, p.y);
    } else {
      m.pts[2] = p.x;
      m.pts[3] = p.y;
      // Shift keeps squares, circles and straight arrows.
      if (e.shiftKey && (m.kind === 'rect' || m.kind === 'ellipse')) {
        const s = Math.max(Math.abs(p.x - m.pts[0]!), Math.abs(p.y - m.pts[1]!));
        m.pts[2] = m.pts[0]! + Math.sign(p.x - m.pts[0]! || 1) * s;
        m.pts[3] = m.pts[1]! + Math.sign(p.y - m.pts[1]! || 1) * s;
      }
    }
    paintShot();
  }
  paintUiSoon();
}

function onUp(e: PointerEvent): void {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (ui.hasPointerCapture(e.pointerId)) ui.releasePointerCapture(e.pointerId);
  if (d.type === 'select') {
    if (d.moved && sel && sel.w >= 2 && sel.h >= 2) selectArea(sel);
    else {
      // A click takes the window under it, or the whole screen.
      const p = toImage(e);
      selectArea(windowAt(windows, p.x, p.y) ?? { x: 0, y: 0, w: W, h: H });
    }
  } else if (d.type === 'resize') {
    syncButtons();
  } else {
    const m = d.mark;
    const box = normRect(m.pts[0]!, m.pts[1]!, m.pts[2] ?? m.pts[0]!, m.pts[3] ?? m.pts[1]!);
    const tiny = m.kind !== 'pen' && m.kind !== 'hl' && Math.max(box.w, box.h) < 3 * k;
    if (tiny) paintShot();
    else addMark(m);
  }
  paintUiSoon();
}

/** The selected part with every mark, at full screen resolution. */
function result(): HTMLCanvasElement {
  commitText();
  const r = sel ?? { x: 0, y: 0, w: W, h: H };
  const c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  c.getContext('2d')!.drawImage(committed, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c;
}

async function png(c: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The picture is too large');
  return new Uint8Array(await blob.arrayBuffer());
}

async function act(fn: () => Promise<void>, failure: string): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (err) {
    console.error(failure, err);
    message(`${failure}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    busy = false;
  }
}

function close(): Promise<void> {
  return api.close().catch((err: unknown) => console.error('Could not close the screenshot', err));
}

const done = () =>
  act(async () => {
    const c = result();
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    await api.copy(new Uint8Array(data.buffer), c.width, c.height);
    c.width = c.height = 0;
    await close();
  }, 'Could not copy the screenshot');

const saveShot = () =>
  act(async () => {
    const c = result();
    const bytes = await png(c);
    c.width = c.height = 0;
    if (await api.save(bytes, shotName(new Date()))) await close();
  }, 'Could not save the screenshot');

const openShot = () =>
  act(async () => {
    const c = result();
    const bytes = await png(c);
    c.width = c.height = 0;
    await api.open(bytes, shotName(new Date()));
    await close();
  }, 'Could not open the screenshot');

function onKey(e: KeyboardEvent): void {
  const typing = e.target === $('txt');
  if (typing) {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelText();
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      commitText();
    }
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (e.key === 'Escape') void close();
  else if (e.key === 'Enter' && phase === 'edit') {
    if ((e.target as HTMLElement).closest('button')) return;
    void done();
  } else if (mod && key === 'z') undo();
  else if (mod && key === 'y') redo();
  else if (mod && key === 'c' && phase === 'edit') void done();
  else if (mod && key === 's' && phase === 'edit') void saveShot();
  else if (!mod && !e.altKey && phase === 'edit' && TOOL_KEYS[key]) setTool(TOOL_KEYS[key]!);
  else return;
  e.preventDefault();
}

function wire(): void {
  ui.addEventListener('pointerdown', onDown);
  ui.addEventListener('pointermove', onMove);
  ui.addEventListener('pointerup', onUp);
  ui.addEventListener('pointercancel', onUp);
  ui.addEventListener('pointerleave', () => {
    pointer = null;
    paintUiSoon();
  });
  ui.addEventListener('dblclick', (e) => {
    const p = toImage(e);
    if (phase === 'edit' && sel && !tool && contains(sel, p.x, p.y)) void done();
  });
  // Right-click: back to choosing the area, or leave if nothing is chosen.
  addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (phase === 'pick') void close();
    else if (!marks.length) backToPick();
  });
  addEventListener('keydown', onKey);
  addEventListener('resize', () => {
    k = W / window.innerWidth;
    placeToolbar();
    paintUiSoon();
  });
  document.querySelectorAll<HTMLElement>('#bar [data-tool]').forEach((b) => {
    b.onclick = () => setTool(b.dataset.tool as Tool);
  });
  document.querySelectorAll<HTMLElement>('#colors button').forEach((b) => {
    b.style.background = b.dataset.color!;
    b.onclick = () => {
      color = b.dataset.color!;
      syncButtons();
    };
  });
  document.querySelectorAll<HTMLElement>('#sizes button').forEach((b) => {
    b.onclick = () => {
      sizeIndex = Number(b.dataset.size);
      syncButtons();
    };
  });
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('doneB').onclick = () => void done();
  $('saveB').onclick = () => void saveShot();
  $('openB').onclick = () => void openShot();
  $('closeB').onclick = () => void close();
  // Keep the bar's clicks from reaching the canvas under it, and from taking the focus: Enter must still
  // copy after a tool was clicked, not press that tool's button again.
  for (const id of ['bar', 'opts'])
    $(id).addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
  $('txt').addEventListener('input', fitText);
  $('txt').addEventListener('blur', commitText);
}

async function start(): Promise<void> {
  api = await bridge();
  const pic = parsePicture(await api.load());
  W = pic.width;
  H = pic.height;
  windows = pic.windows;
  k = W / window.innerWidth;
  for (const c of [original, committed, shot]) {
    c.width = W;
    c.height = H;
  }
  readCtx = original.getContext('2d', { willReadFrequently: true })!;
  readCtx.putImageData(new ImageData(pic.rgba, W, H), 0, 0);
  rebuild();
  wire();
  syncButtons();
  paintUi();
  await api.ready();
  window.focus();
}

start().catch(async (err: unknown) => {
  console.error('The screenshot could not be shown', err);
  message('The screenshot could not be shown');
  setTimeout(() => void api?.close(), 2500);
});
