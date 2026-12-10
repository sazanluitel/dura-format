import { S, type Point } from '../state';
import { clamp } from '../geometry';
import { commit, history, undo } from '../actions';
import { byId, hasDragType, toast } from '../ui/dom';
import { setTool, ui } from '../ui/toolbar';
import { addItem, drawItems } from '../items/items';
import { addText } from '../annotate/text';
import { paintAll } from '../annotate/ink';
import { forgetPointer, hideGhost, moveGhost, setPlace } from '../library/carry';
import { renderLib } from '../library/library';
import { pageAction, type PageAction } from '../pages/pageActions';
import type { OpenedFile } from '../platform';
import { loadPdf } from './pdfjs';
import { dropView, ensureView, getView, observePages, refreshNear, setPageProxies } from './pageView';

const PAGE_TOOLS: Record<PageAction, [string, string]> = {
  del: ['Delete this page', '<path d="M6 6l12 12M18 6L6 18"/>'],
  up: ['Move page up', '<path d="M12 19V5M6 11l6-6 6 6"/>'],
  down: ['Move page down', '<path d="M12 5v14M6 13l6 6 6-6"/>'],
  rot: ['Rotate page 90°', '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>'],
};
const PAGE_TOOL_ORDER: PageAction[] = ['del', 'up', 'down', 'rot'];

export const pageEl = (p: number): HTMLElement | null => getView(p)?.el ?? null;

const SKELETON = `<div class="sk" aria-hidden="true">${'<i></i>'.repeat(8)}</div>`;

/** Shows two placeholder pages while the first PDF loads; returns a function that undoes it. */
function showOpening(): () => void {
  const box = byId('pages');
  if (S.pdf) return () => {}; // keep the current document visible until the new one is ready
  const before = [...box.childNodes];
  const ghost = () => {
    const el = document.createElement('div');
    el.className = 'pgs';
    el.style.width = `${595 * S.scale}px`;
    el.style.height = `${842 * S.scale}px`;
    el.innerHTML = SKELETON;
    return el;
  };
  box.replaceChildren(ghost(), ghost());
  box.setAttribute('aria-busy', 'true');
  return () => {
    box.removeAttribute('aria-busy');
    if (box.querySelector('.pgs')) box.replaceChildren(...before);
  };
}

export async function openDocument(file: OpenedFile): Promise<void> {
  const restore = showOpening();
  try {
    const pdf = await loadPdf(file.bytes.slice());
    // Page sizes are needed up front so every page gets a placeholder of the right size.
    const proxies = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
    const old = S.pdf;
    S.bytes = file.bytes;
    S.name = file.name || 'document.pdf';
    S.pdf = pdf;
    S.items = [];
    S.strokes = [];
    S.sel = null;
    history.reset();
    S.pages = [];
    S.pord = [...Array(pdf.numPages).keys()];
    S.prot = S.pord.map(() => 0);
    setPageProxies(proxies);
    if (old) void old.loadingTask.destroy();
    byId('pages').replaceChildren();
    observePages();
    await renderDocument();
    renderLib();
    commit();
    toast(`Opened ${pdf.numPages} page${pdf.numPages > 1 ? 's' : ''}`);
  } catch (e) {
    console.error(e);
    restore();
    toast('Could not open this PDF');
  }
  byId('pages').removeAttribute('aria-busy');
}

function buildPageShell(p: number): HTMLElement {
  const w = document.createElement('div');
  w.className = 'pg';
  w.dataset.i = String(p);
  w.innerHTML = `${SKELETON}<span class="pn"></span><div class="ptools"><div class="pin">${PAGE_TOOL_ORDER.map(
    (k) =>
      `<button data-a="${k}" title="${PAGE_TOOLS[k][0]}" aria-label="${PAGE_TOOLS[k][0]}"><svg viewBox="0 0 24 24">${PAGE_TOOLS[k][1]}</svg></button>`,
  ).join('')}</div></div>`;
  w.querySelector<HTMLElement>('.ptools')!.onclick = (e) => {
    e.stopPropagation();
    const bt = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (bt && !bt.disabled) void pageAction(bt.dataset.a as PageAction, p);
  };
  bindPage(w, p);
  return w;
}

/**
 * Lays out every page in display order as a placeholder of the right size. Pages near the viewport are
 * rendered by the observers in pageView.ts; existing pages keep their canvases where possible.
 */
export async function renderDocument(): Promise<void> {
  if (!S.pdf) return;
  const box = byId('pages');
  const keep = new Set(S.pord);
  for (const el of [...box.children]) {
    const i = (el as HTMLElement).dataset.i;
    if (i === undefined) el.remove();
    else if (!keep.has(Number(i))) dropView(Number(i));
  }
  // Move only the elements that are out of place, so unchanged pages keep their canvases and scroll position.
  let prev: Element | null = null;
  for (const p of S.pord) {
    const v = ensureView(p, buildPageShell);
    const want: Element | null = prev ? prev.nextElementSibling : box.firstElementChild;
    if (want !== v.el) box.insertBefore(v.el, want);
    prev = v.el;
  }
  drawItems();
  paintAll();
  updatePageUi();
  refreshNear();
}

/** Updates a page after its rotation changed. */
export async function rerenderPage(p: number): Promise<void> {
  if (!S.pdf) return;
  ensureView(p, buildPageShell);
  refreshNear();
}

export function removePage(p: number): void {
  dropView(p);
}

/** The page at the top of the visible area and how far down it is scrolled (0..1). */
function scrollAnchor(): { el: HTMLElement; frac: number; top: number } | null {
  const top = byId('main').querySelector('.bar')!.getBoundingClientRect().bottom;
  for (const p of S.pord) {
    const el = pageEl(p);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom > top) return { el, frac: r.height ? (top - r.top) / r.height : 0, top };
  }
  return null;
}

export function zoom(factor: number): void {
  S.scale = clamp(+(S.scale * factor).toFixed(2), 0.5, 3);
  if (!S.pdf) {
    ui();
    return;
  }
  const anchor = scrollAnchor();
  void renderDocument();
  // Keep the same part of the same page at the top of the view.
  if (anchor) {
    const r = anchor.el.getBoundingClientRect();
    byId('main').scrollTop += r.top + anchor.frac * r.height - anchor.top;
  }
}

/** Puts the page tools inside the page edge when there is no room beside it. */
export function fitPageTools(): void {
  const mr = byId('main').getBoundingClientRect();
  const els = [...document.querySelectorAll<HTMLElement>('.pg')];
  // Read every position first, then write, to avoid a layout per page.
  const tuck = els.map((el) => el.getBoundingClientRect().right + 56 > mr.right - 12);
  els.forEach((el, i) => el.classList.toggle('tin', tuck[i]!));
}

export function updatePageUi(): void {
  fitPageTools();
  const els = [...document.querySelectorAll<HTMLElement>('.pg')];
  const n = els.length;
  els.forEach((el, i) => {
    el.querySelector('.pn')!.textContent = `Page ${i + 1} of ${n}`;
    const q = (a: PageAction) => el.querySelector<HTMLButtonElement>(`[data-a="${a}"]`)!;
    q('up').disabled = i === 0;
    q('down').disabled = i === n - 1;
    q('del').disabled = n <= 1;
  });
}

function bindPage(w: HTMLElement, pi: number): void {
  const toPage = (e: MouseEvent): Point => {
    const r = w.getBoundingClientRect();
    return [(e.clientX - r.left) / S.scale, (e.clientY - r.top) / S.scale];
  };
  w.ondragover = (e) => {
    if (hasDragType(e, 'text/x-asset')) {
      e.preventDefault();
      w.classList.add('over');
    }
  };
  w.ondragleave = () => w.classList.remove('over');
  w.onpointermove = (e) => {
    if (!S.place) return;
    if ((e.target as HTMLElement).closest('.ptools')) {
      hideGhost();
      return;
    }
    moveGhost(e, w);
  };
  w.onpointerleave = forgetPointer;
  w.ondrop = (e) => {
    const t = e.dataTransfer?.getData('text/x-asset');
    w.classList.remove('over');
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    setTool('select');
    addItem(t, pi, ...toPage(e));
  };
  w.onclick = (e) => {
    if ((e.target as HTMLElement).closest('.it,.ptools')) return;
    if (S.place) {
      // Single click stamps the image; a double-click releases it without leaving an extra copy.
      if (e.detail >= 2) {
        if (S.lastPlace && Date.now() - S.lastPlace < 600) {
          S.lastPlace = 0;
          undo();
        }
        setPlace(null);
        return;
      }
      addItem(S.place, pi, ...toPage(e));
      S.lastPlace = Date.now();
    } else if (S.tool === 'text') {
      addText(pi, ...toPage(e));
    } else if (S.sel) {
      S.sel = null;
      drawItems();
    }
  };
}

export function initViewer(): void {
  addEventListener('resize', fitPageTools);
  // The scroll container changes at the narrow-screen breakpoint, so the observers must follow it.
  matchMedia('(max-width:760px)').addEventListener('change', () => {
    if (S.pdf) {
      observePages();
      refreshNear();
    }
  });
}
