import { GRID_DEFAULT_SCALE, GRID_MAX_SCALE, GRID_MIN_SCALE, S } from '../state';
import { clamp } from '../geometry';
import { commit } from '../actions';
import { byId } from '../ui/dom';
import { onDocumentChange } from '../events';
import { pageVersion, renderComposite, type CompositeJob } from '../render/composite';
import { renderDocument } from '../viewer/viewer';
import { movePages } from './pageRanges';

/**
 * The Multi page view: every page as a small numbered preview (with the user's additions), for selecting
 * and rearranging pages. Like the page view, only previews near the viewport hold canvases.
 */
interface Tile {
  p: number;
  el: HTMLElement;
  pg: HTMLElement;
  canvas: HTMLCanvasElement | null;
  job: CompositeJob | null;
  /** pageVersion() and scale of the picture on screen (or being drawn). */
  version: string;
  scale: number;
}

const A4: [number, number] = [595, 842];
const NEAR_MARGIN = '100% 0px';
const FAR_MARGIN = '300% 0px';
// A few previews at a time keep the grid responsive while scrolling; each one is small.
const MAX_JOBS = 3;
const DRAG_START_PX = 6;
const AUTOSCROLL_EDGE = 48;

let gridScale = GRID_DEFAULT_SCALE;
let active = false;
const tiles = new Map<number, Tile>();
const near = new Set<number>();
const selected = new Set<number>();
// The fixed end of a Shift range, and the end that moves with Shift+click or Shift+arrow.
let anchor: number | null = null;
let lead: number | null = null;
let running = 0;
let nearObserver: IntersectionObserver | null = null;
let farObserver: IntersectionObserver | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let holding = false;
let onSelectionChange: () => void = () => {};
let onOpenPage: (p: number) => void = () => {};

const grid = () => byId('grid');

export const gridZoom = (): number => gridScale;
export const isGridActive = (): boolean => active;

/** Selected pages in display order. */
export const selectedPages = (): number[] => S.pord.filter((p) => selected.has(p));

/** Pixels per point for page p: the zoom, made smaller for pages that would not fit the A4-shaped cell. */
function tileScale(p: number): number {
  const size = S.pages[p];
  if (!size) return gridScale;
  return Math.min(gridScale, (A4[0] * gridScale) / size.w, (A4[1] * gridScale) / size.h);
}

function sizeTile(t: Tile): void {
  const size = S.pages[t.p];
  if (!size) return;
  const k = tileScale(t.p);
  t.pg.style.width = `${Math.round(size.w * k)}px`;
  t.pg.style.height = `${Math.round(size.h * k)}px`;
}

function setCellSize(): void {
  grid().style.setProperty('--cw', `${Math.round(A4[0] * gridScale)}px`);
  grid().style.setProperty('--ch', `${Math.round(A4[1] * gridScale)}px`);
}

function buildTile(p: number): Tile {
  const el = document.createElement('div');
  el.className = 'gtile';
  el.dataset.i = String(p);
  el.setAttribute('role', 'option');
  el.innerHTML =
    '<div class="tcell"><div class="tpg"><div class="sk" aria-hidden="true"></div></div></div><span class="tn"></span>';
  const t: Tile = {
    p,
    el,
    pg: el.querySelector<HTMLElement>('.tpg')!,
    canvas: null,
    job: null,
    version: '',
    scale: 0,
  };
  sizeTile(t);
  nearObserver?.observe(el);
  farObserver?.observe(el);
  return t;
}

function freeTile(t: Tile): void {
  t.job?.cancel();
  t.job = null;
  if (t.canvas) {
    t.canvas.width = t.canvas.height = 0;
    t.canvas.remove();
  }
  t.canvas = null;
  t.version = '';
  t.scale = 0;
  t.el.classList.remove('ready');
}

function dropTile(t: Tile): void {
  freeTile(t);
  nearObserver?.unobserve(t.el);
  farObserver?.unobserve(t.el);
  t.el.remove();
  tiles.delete(t.p);
  near.delete(t.p);
}

const stale = (t: Tile): boolean => t.scale !== tileScale(t.p) || t.version !== pageVersion(t.p);

/** Starts drawing stale previews near the viewport, in page order, a few at a time. */
function pump(): void {
  if (!active || holding) return;
  for (const p of S.pord) {
    if (running >= MAX_JOBS) return;
    const t = tiles.get(p);
    if (!t || !near.has(p) || t.job || !stale(t)) continue;
    draw(t);
  }
}

function draw(t: Tile): void {
  const scale = tileScale(t.p);
  const version = pageVersion(t.p);
  let job: CompositeJob;
  try {
    job = renderComposite(t.p, scale);
  } catch (err) {
    console.error(`Could not draw a preview of page ${t.p + 1}`, err);
    return;
  }
  t.job = job;
  running++;
  job.promise
    .then((done) => {
      if (!done || t.job !== job) {
        job.canvas.width = job.canvas.height = 0;
        return;
      }
      if (t.canvas) {
        t.canvas.width = t.canvas.height = 0;
        t.canvas.remove();
      }
      t.canvas = job.canvas;
      t.pg.appendChild(job.canvas);
      t.version = version;
      t.scale = scale;
      t.el.classList.add('ready');
    })
    .catch((err: unknown) => console.error(`Could not draw a preview of page ${t.p + 1}`, err))
    .finally(() => {
      if (t.job === job) t.job = null;
      running--;
      pump();
    });
}

function observe(): void {
  nearObserver?.disconnect();
  farObserver?.disconnect();
  near.clear();
  const root = byId('main');
  nearObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const p = Number((e.target as HTMLElement).dataset.i);
        if (e.isIntersecting) near.add(p);
        else near.delete(p);
      }
      pump();
    },
    { root, rootMargin: NEAR_MARGIN },
  );
  farObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const t = tiles.get(Number((e.target as HTMLElement).dataset.i));
        if (t && !e.isIntersecting) freeTile(t);
      }
    },
    { root, rootMargin: FAR_MARGIN },
  );
  for (const t of tiles.values()) {
    nearObserver.observe(t.el);
    farObserver.observe(t.el);
  }
}

function paintSelection(): void {
  for (const t of tiles.values()) {
    const on = selected.has(t.p);
    t.el.classList.toggle('sel', on);
    t.el.setAttribute('aria-selected', String(on));
  }
  onSelectionChange();
}

/** Brings the tiles in line with the page order: adds, removes and moves tiles, renumbers them. */
export function syncGrid(): void {
  if (!active) return;
  const box = grid();
  const keep = new Set(S.pord);
  for (const t of [...tiles.values()]) if (!keep.has(t.p)) dropTile(t);
  for (const p of [...selected]) if (!keep.has(p)) selected.delete(p);
  if (anchor != null && !keep.has(anchor)) anchor = null;
  if (lead != null && !keep.has(lead)) lead = anchor;
  let prev: Element | null = null;
  S.pord.forEach((p, i) => {
    let t = tiles.get(p);
    if (!t) {
      t = buildTile(p);
      tiles.set(p, t);
    }
    sizeTile(t);
    t.el.querySelector('.tn')!.textContent = String(i + 1);
    t.el.setAttribute('aria-label', `Page ${i + 1}`);
    const want: Element | null = prev ? prev.nextElementSibling : box.firstElementChild;
    if (want !== t.el) box.insertBefore(t.el, want);
    prev = t.el;
  });
  paintSelection();
  pump();
}

function resetGrid(): void {
  for (const t of [...tiles.values()]) dropTile(t);
  selected.clear();
  anchor = lead = null;
}

export function showGrid(): void {
  active = true;
  setCellSize();
  observe();
  syncGrid();
}

export function hideGrid(): void {
  active = false;
  for (const t of tiles.values()) {
    t.job?.cancel();
    t.job = null;
  }
}

/** Scrolls so page p's preview is in view. */
export function revealTile(p: number, block: ScrollLogicalPosition = 'nearest'): void {
  tiles.get(p)?.el.scrollIntoView({ block });
}

export function setSelection(keys: Iterable<number>, newAnchor: number | null = null): void {
  selected.clear();
  for (const p of keys) if (S.pord.includes(p)) selected.add(p);
  anchor = lead = newAnchor ?? selectedPages()[0] ?? null;
  paintSelection();
}

export const selectAll = (): void => setSelection(S.pord, S.pord[0] ?? null);
export const clearSelection = (): void => setSelection([]);

/** Selects from the anchor to p (Shift); with `additive` the range is added to the selection (Ctrl+Shift). */
function selectRange(p: number, additive: boolean): void {
  const from = S.pord.indexOf(anchor ?? p);
  const to = S.pord.indexOf(p);
  if (from < 0 || to < 0) return setSelection([p], p);
  if (!additive) selected.clear();
  for (const k of S.pord.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(k);
  lead = p;
  paintSelection();
}

function toggle(p: number): void {
  if (selected.has(p)) selected.delete(p);
  else selected.add(p);
  anchor = lead = p;
  paintSelection();
}

/**
 * Sets the preview zoom. While zooming continuously (Ctrl+wheel) the previews are only stretched and
 * are drawn sharp once zooming pauses.
 */
export function setGridZoom(scale: number, continuous = false): void {
  const next = clamp(scale, GRID_MIN_SCALE, GRID_MAX_SCALE);
  if (!Number.isFinite(next)) return;
  const main = byId('main');
  const ratio =
    main.scrollHeight > main.clientHeight ? main.scrollTop / (main.scrollHeight - main.clientHeight) : 0;
  gridScale = next;
  if (!active) return;
  setCellSize();
  for (const t of tiles.values()) sizeTile(t);
  main.scrollTop = ratio * (main.scrollHeight - main.clientHeight);
  clearTimeout(refreshTimer);
  if (continuous) {
    holding = true;
    refreshTimer = setTimeout(() => {
      holding = false;
      pump();
    }, 150);
  } else {
    holding = false;
    pump();
  }
}

/** Arrow keys: selects the previous or next page; with Shift the selection grows or shrinks instead. */
export function stepSelection(dir: -1 | 1, extend: boolean): void {
  if (!S.pord.length) return;
  const i = lead != null ? S.pord.indexOf(lead) : -1;
  const next =
    i < 0 ? S.pord[dir > 0 ? 0 : S.pord.length - 1]! : S.pord[clamp(i + dir, 0, S.pord.length - 1)]!;
  if (extend && anchor != null) selectRange(next, false);
  else setSelection([next], next);
  revealTile(next);
}

interface Press {
  p: number;
  x: number;
  y: number;
  id: number;
  ctrl: boolean;
  shift: boolean;
  /** Pointer went down on a page that was already selected (the click may still narrow the selection). */
  wasSelected: boolean;
}

interface Drag {
  moving: Set<number>;
  ghost: HTMLElement;
  marker: HTMLElement;
  target: number;
  x: number;
  y: number;
  raf: number;
}

let press: Press | null = null;
let drag: Drag | null = null;

const tileAt = (target: EventTarget | null): Tile | undefined => {
  const el = (target as HTMLElement | null)?.closest<HTMLElement>('.gtile');
  return el ? tiles.get(Number(el.dataset.i)) : undefined;
};

/** Where a drop at screen point (x, y) would land: the gap before this position of the page order. */
function dropIndex(
  x: number,
  y: number,
): { index: number; left: number; top: number; height: number } | null {
  const rects = S.pord.map((p) => tiles.get(p)?.el.getBoundingClientRect());
  if (!rects.length || rects.some((r) => !r)) return null;
  const rs = rects as DOMRect[];
  const gap = 16;
  // Group the tiles into rows (same top edge), then find the row under the pointer.
  let rowStart = 0;
  for (let i = 0; i <= rs.length; i++) {
    if (i < rs.length && Math.abs(rs[i]!.top - rs[rowStart]!.top) < 1) continue;
    const row = rs.slice(rowStart, i);
    const top = row[0]!.top;
    const bottom = Math.max(...row.map((r) => r.bottom));
    const isLast = i === rs.length;
    if (y <= bottom + gap / 2 || isLast) {
      for (let k = 0; k < row.length; k++) {
        const r = row[k]!;
        if (x < r.left + r.width / 2)
          return { index: rowStart + k, left: r.left - gap / 2, top, height: bottom - top };
      }
      const last = row[row.length - 1]!;
      return { index: i, left: last.right + gap / 2, top, height: bottom - top };
    }
    rowStart = i;
  }
  return null;
}

function placeMarker(d: Drag): void {
  const at = dropIndex(d.x, d.y);
  if (!at) return;
  d.target = at.index;
  const box = grid().getBoundingClientRect();
  d.marker.style.left = `${at.left - box.left - 1}px`;
  d.marker.style.top = `${at.top - box.top}px`;
  d.marker.style.height = `${at.height}px`;
  d.marker.hidden = false;
}

function startDrag(e: PointerEvent, pr: Press): void {
  if (!selected.has(pr.p)) setSelection([pr.p], pr.p);
  const moving = new Set(selected);
  const ghost = document.createElement('div');
  ghost.className = 'tdrag';
  const first = tiles.get(selectedPages()[0] ?? pr.p);
  if (first?.canvas) {
    const c = document.createElement('canvas');
    const w = 72;
    c.width = w * (window.devicePixelRatio || 1);
    c.height = Math.round((c.width * first.canvas.height) / first.canvas.width);
    c.getContext('2d')?.drawImage(first.canvas, 0, 0, c.width, c.height);
    ghost.appendChild(c);
  }
  const label = document.createElement('span');
  label.textContent = moving.size === 1 ? '1 page' : `${moving.size} pages`;
  ghost.appendChild(label);
  document.body.appendChild(ghost);
  const marker = document.createElement('div');
  marker.className = 'tmark';
  marker.hidden = true;
  grid().appendChild(marker);
  for (const p of moving) tiles.get(p)?.el.classList.add('moving');
  grid().classList.add('dragging');
  drag = { moving, ghost, marker, target: -1, x: e.clientX, y: e.clientY, raf: 0 };
  // Captured only once dragging, so a plain click and double-click still reach the page under the pointer.
  grid().setPointerCapture(e.pointerId);
  moveDrag(e.clientX, e.clientY);
  autoScroll();
}

function moveDrag(x: number, y: number): void {
  if (!drag) return;
  drag.x = x;
  drag.y = y;
  drag.ghost.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
  placeMarker(drag);
}

/** Scrolls while the pointer is held near the top or bottom edge of the view during a drag. */
function autoScroll(): void {
  if (!drag) return;
  const main = byId('main');
  const r = main.getBoundingClientRect();
  const top = main.querySelector('.bar')!.getBoundingClientRect().bottom;
  const bottom =
    Math.min(r.bottom, window.innerHeight) -
    (main.querySelector('.sbar')?.getBoundingClientRect().height ?? 0);
  let dy = 0;
  if (drag.y < top + AUTOSCROLL_EDGE) dy = -Math.ceil((top + AUTOSCROLL_EDGE - drag.y) / 3);
  else if (drag.y > bottom - AUTOSCROLL_EDGE) dy = Math.ceil((drag.y - bottom + AUTOSCROLL_EDGE) / 3);
  if (dy) {
    main.scrollTop += clamp(dy, -24, 24);
    placeMarker(drag);
  }
  drag.raf = requestAnimationFrame(autoScroll);
}

function endDrag(apply: boolean): void {
  if (!drag) return;
  const d = drag;
  drag = null;
  cancelAnimationFrame(d.raf);
  d.ghost.remove();
  d.marker.remove();
  grid().classList.remove('dragging');
  for (const t of tiles.values()) t.el.classList.remove('moving');
  if (!apply || d.target < 0) return;
  const next = movePages(S.pord, d.moving, d.target);
  if (next.every((p, i) => p === S.pord[i])) return;
  S.pord = next;
  void renderDocument({ deferRender: true });
  syncGrid();
  commit();
}

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || drag) return;
  const t = tileAt(e.target);
  if (!t) {
    if (e.target === grid()) clearSelection();
    return;
  }
  e.preventDefault();
  grid().focus({ preventScroll: true });
  const ctrl = e.ctrlKey || e.metaKey;
  press = {
    p: t.p,
    x: e.clientX,
    y: e.clientY,
    id: e.pointerId,
    ctrl,
    shift: e.shiftKey,
    wasSelected: selected.has(t.p),
  };
  if (e.shiftKey) selectRange(t.p, ctrl);
  else if (!ctrl && !selected.has(t.p)) setSelection([t.p], t.p);
}

function onPointerMove(e: PointerEvent): void {
  if (drag) return moveDrag(e.clientX, e.clientY);
  if (!press || e.pointerId !== press.id) return;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START_PX) return;
  const pr = press;
  press = null;
  startDrag(e, pr);
}

function onPointerUp(e: PointerEvent): void {
  if (drag) return endDrag(true);
  const pr = press;
  press = null;
  if (!pr || e.pointerId !== pr.id || pr.shift) return;
  // A plain click on a page of a larger selection narrows it to that page; Ctrl+click toggles.
  if (pr.ctrl) toggle(pr.p);
  else if (pr.wasSelected) setSelection([pr.p], pr.p);
}

function onPointerCancel(): void {
  press = null;
  endDrag(false);
}

/** Cancels a drag in progress (Escape). Returns true if there was one. */
export function cancelDrag(): boolean {
  if (!drag) return false;
  endDrag(false);
  return true;
}

export function initGrid(handlers: { selectionChanged: () => void; openPage: (p: number) => void }): void {
  onSelectionChange = handlers.selectionChanged;
  onOpenPage = handlers.openPage;
  const box = grid();
  box.addEventListener('pointerdown', onPointerDown);
  box.addEventListener('pointermove', onPointerMove);
  box.addEventListener('pointerup', onPointerUp);
  box.addEventListener('pointercancel', onPointerCancel);
  box.addEventListener('lostpointercapture', () => {
    if (drag) endDrag(false);
    press = null;
  });
  box.addEventListener('dblclick', (e) => {
    const t = tileAt(e.target);
    if (t) onOpenPage(t.p);
  });
  onDocumentChange((kind) => {
    if (kind === 'open') resetGrid();
    if (active) syncGrid();
  });
}
