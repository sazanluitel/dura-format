import { RenderingCancelledException, type RenderTask } from 'pdfjs-dist';
import { proxyOf } from '../document/sources';
import { S, type PageSize } from '../state';
import { byId } from '../ui/dom';
import { bindInk, paintPage } from '../annotate/ink';
import { addOverlays, removeOverlays } from './overlays';

/**
 * Only pages near the viewport hold canvases. Every other page is an empty element of the right size, so
 * scrolling, page labels and placed items work as before while memory stays flat for long documents.
 */
export interface PageView {
  p: number;
  el: HTMLElement;
  /** Total displayed rotation (page /Rotate + user rotation). */
  rot: number;
  canvas: HTMLCanvasElement | null;
  ink: HTMLCanvasElement | null;
  /** Zoom the current canvas was rendered at; 0 when nothing is rendered. */
  renderedScale: number;
  /** Zoom of the render in progress; 0 when none. */
  pendingScale: number;
  task: RenderTask | null;
}

// Render pages within one screen height of the viewport; free them once they are three screens away.
// The gap between the two stops pages at the edge from being rendered and freed over and over.
const NEAR_MARGIN = '100% 0px';
const FAR_MARGIN = '300% 0px';

const views = new Map<number, PageView>();
const near = new Set<number>();
let nearObserver: IntersectionObserver | null = null;
let farObserver: IntersectionObserver | null = null;
/** Frees every page view; used when a different document is opened. */
export function resetViews(): void {
  for (const p of [...views.keys()]) dropView(p);
}

export const getView = (p: number): PageView | undefined => views.get(p);

const totalRotation = (p: number): number => ((proxyOf(p)?.rotate ?? 0) + (S.prot[p] ?? 0)) % 360;

/** Displayed size of a page in points at zoom 1. */
function baseSize(p: number, rot: number): PageSize {
  const page = proxyOf(p);
  if (!page) throw new Error(`Page ${p + 1} is not part of the open document`);
  const vp = page.getViewport({ scale: 1, rotation: rot });
  return { w: vp.width, h: vp.height };
}

function freeCanvas(c: HTMLCanvasElement | null): void {
  if (!c) return;
  // Shrinking first makes browsers release the bitmap memory immediately.
  c.width = c.height = 0;
  c.remove();
}

function sizeShell(v: PageView): void {
  const s = S.pages[v.p]!;
  v.el.style.width = `${s.w * S.scale}px`;
  v.el.style.height = `${s.h * S.scale}px`;
  // The text and link layers size themselves from this, so zooming does not rebuild them.
  v.el.style.setProperty('--total-scale-factor', String(S.scale));
  // Keep showing the old raster, stretched, until the sharp one is ready.
  for (const c of [v.canvas, v.ink]) {
    if (!c) continue;
    c.style.width = v.el.style.width;
    c.style.height = v.el.style.height;
  }
}

/** Creates or updates the element for page p, keeping its canvases when nothing about it changed. */
export function ensureView(p: number, build: (p: number) => HTMLElement): PageView {
  const rot = totalRotation(p);
  let v = views.get(p);
  if (!v) {
    v = { p, el: build(p), rot, canvas: null, ink: null, renderedScale: 0, pendingScale: 0, task: null };
    views.set(p, v);
    S.pages[p] = baseSize(p, rot);
    sizeShell(v);
    nearObserver?.observe(v.el);
    farObserver?.observe(v.el);
    return v;
  }
  if (v.rot !== rot) {
    v.rot = rot;
    S.pages[p] = baseSize(p, rot);
    release(v);
  }
  sizeShell(v);
  return v;
}

/** Removes a page element (deleted page); undo recreates it. */
export function dropView(p: number): void {
  const v = views.get(p);
  if (!v) return;
  release(v);
  nearObserver?.unobserve(v.el);
  farObserver?.unobserve(v.el);
  v.el.remove();
  views.delete(p);
  near.delete(p);
}

export function release(v: PageView): void {
  v.task?.cancel();
  v.task = null;
  v.pendingScale = 0;
  freeCanvas(v.canvas);
  freeCanvas(v.ink);
  v.canvas = v.ink = null;
  v.renderedScale = 0;
  v.el.classList.remove('ready');
  removeOverlays(v.p);
  proxyOf(v.p)?.cleanup();
}

function makeCanvas(w: number, h: number, dpr: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.floor(w * dpr);
  c.height = Math.floor(h * dpr);
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  return c;
}

const pagePoint =
  (el: HTMLElement) =>
  (e: MouseEvent): [number, number] => {
    const r = el.getBoundingClientRect();
    return [(e.clientX - r.left) / S.scale, (e.clientY - r.top) / S.scale];
  };

/** Renders page p at the current zoom if it is not already. */
export async function renderView(v: PageView): Promise<void> {
  const scale = S.scale;
  if (v.renderedScale === scale || v.pendingScale === scale) return;
  const page = proxyOf(v.p);
  if (!page) return;
  v.task?.cancel();
  const dpr = window.devicePixelRatio || 1;
  const vp = page.getViewport({ scale, rotation: v.rot });

  // The ink layer is cheap, so it is swapped in at once and drawing works before the page raster arrives.
  const ink = makeCanvas(vp.width, vp.height, dpr);
  ink.className = 'ink';
  freeCanvas(v.ink);
  v.ink = ink;
  const firstItem = v.el.querySelector('.it');
  v.el.insertBefore(ink, firstItem);
  bindInk(ink, v.p, pagePoint(v.el));
  paintPage(v.p);

  const c = makeCanvas(vp.width, vp.height, dpr);
  const task = page.render({
    canvas: c,
    viewport: vp,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  });
  v.task = task;
  v.pendingScale = scale;
  try {
    await task.promise;
  } catch (err) {
    if (!(err instanceof RenderingCancelledException)) console.error(`Could not render page ${v.p + 1}`, err);
    if (v.task === task) {
      v.task = null;
      v.pendingScale = 0;
    }
    freeCanvas(c);
    return;
  }
  if (v.task !== task) {
    freeCanvas(c);
    return;
  }
  v.task = null;
  v.pendingScale = 0;
  v.renderedScale = scale;
  freeCanvas(v.canvas);
  v.canvas = c;
  v.el.insertBefore(c, v.ink);
  v.el.classList.add('ready');
  void addOverlays(v.p, v.el, v.rot);
}

/** Renders every page currently near the viewport (after zoom, rotation or undo). */
export function refreshNear(): void {
  clearTimeout(refreshTimer);
  holding = false;
  for (const p of near) {
    const v = views.get(p);
    if (v) void renderView(v);
  }
}

// While the user is zooming continuously (Ctrl+wheel, pinch) pages are only stretched; they are drawn
// sharp once zooming pauses, instead of once per wheel event.
let holding = false;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

export function scheduleRefresh(delayMs = 150): void {
  holding = true;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshNear, delayMs);
}

function scrollRoot(): HTMLElement | null {
  const main = byId('main');
  // On narrow screens the page itself scrolls instead of <main>.
  return getComputedStyle(main).overflowY === 'visible' ? null : main;
}

const viewOf = (el: Element) => views.get(Number((el as HTMLElement).dataset.i));

/** (Re)creates the observers; call after opening a document or when the scroll container changes. */
export function observePages(): void {
  nearObserver?.disconnect();
  farObserver?.disconnect();
  near.clear();
  const root = scrollRoot();
  nearObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const v = viewOf(e.target);
        if (!v) continue;
        v.el.classList.toggle('near', e.isIntersecting);
        if (e.isIntersecting) {
          near.add(v.p);
          if (!holding) void renderView(v);
        } else near.delete(v.p);
      }
    },
    { root, rootMargin: NEAR_MARGIN },
  );
  farObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const v = viewOf(e.target);
        if (v && !e.isIntersecting && (v.canvas || v.task)) release(v);
      }
    },
    { root, rootMargin: FAR_MARGIN },
  );
  for (const v of views.values()) {
    nearObserver.observe(v.el);
    farObserver.observe(v.el);
  }
}
