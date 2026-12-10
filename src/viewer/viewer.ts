import { S, type Point } from '../state';
import { clamp } from '../geometry';
import { commit, history, undo } from '../actions';
import { byId, hasDragType, toast } from '../ui/dom';
import { setTool, ui } from '../ui/toolbar';
import { addItem, drawItems } from '../items/items';
import { addText } from '../annotate/text';
import { bindInk, paintAll } from '../annotate/ink';
import { forgetPointer, hideGhost, moveGhost, setPlace } from '../library/carry';
import { renderLib } from '../library/library';
import { pageAction, type PageAction } from '../pages/pageActions';
import type { OpenedFile } from '../platform';
import { loadPdf } from './pdfjs';

const PAGE_TOOLS: Record<PageAction, [string, string]> = {
  del: ['Delete this page', '<path d="M6 6l12 12M18 6L6 18"/>'],
  up: ['Move page up', '<path d="M12 19V5M6 11l6-6 6 6"/>'],
  down: ['Move page down', '<path d="M12 5v14M6 13l6 6 6-6"/>'],
  rot: ['Rotate page 90°', '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>'],
};
const PAGE_TOOL_ORDER: PageAction[] = ['del', 'up', 'down', 'rot'];

// Bumped on every full re-render so an older, slower render stops instead of mixing pages.
let renderGen = 0;

export const pageEl = (p: number): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.pg[data-i="${p}"]`);

export async function openDocument(file: OpenedFile): Promise<void> {
  try {
    const pdf = await loadPdf(file.bytes.slice());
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
    if (old) void old.loadingTask.destroy();
    await renderDocument();
    renderLib();
    commit();
    toast(`Opened ${pdf.numPages} page${pdf.numPages > 1 ? 's' : ''}`);
  } catch (e) {
    console.error(e);
    toast('Could not open this PDF');
  }
}

/** Renders one page into a new page element, replacing `old` or appending to `box`. */
async function renderPage(
  p: number,
  box: HTMLElement | null,
  old: HTMLElement | null,
  gen: number,
): Promise<HTMLElement | null> {
  const pdf = S.pdf;
  if (!pdf) return null;
  const dpr = window.devicePixelRatio || 1;
  const page = await pdf.getPage(p + 1);
  if (gen !== renderGen) return null;
  const rot = (page.rotate + (S.prot[p] ?? 0)) % 360;
  const vp = page.getViewport({ scale: S.scale, rotation: rot });
  const base = page.getViewport({ scale: 1, rotation: rot });
  const w = document.createElement('div');
  w.className = 'pg';
  w.dataset.i = String(p);
  w.style.width = `${vp.width}px`;
  w.style.height = `${vp.height}px`;
  const makeCanvas = () => {
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width * dpr);
    c.height = Math.floor(vp.height * dpr);
    c.style.width = `${vp.width}px`;
    c.style.height = `${vp.height}px`;
    return c;
  };
  const c = makeCanvas();
  const ink = makeCanvas();
  ink.className = 'ink';
  w.innerHTML = `<span class="pn"></span><div class="ptools"><div class="pin">${PAGE_TOOL_ORDER.map(
    (k) =>
      `<button data-a="${k}" title="${PAGE_TOOLS[k][0]}" aria-label="${PAGE_TOOLS[k][0]}"><svg viewBox="0 0 24 24">${PAGE_TOOLS[k][1]}</svg></button>`,
  ).join('')}</div></div>`;
  w.append(c, ink);
  w.querySelector<HTMLElement>('.ptools')!.onclick = (e) => {
    e.stopPropagation();
    const bt = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (bt && !bt.disabled) void pageAction(bt.dataset.a as PageAction, p);
  };
  S.pages[p] = { w: base.width, h: base.height };
  if (old) old.replaceWith(w);
  else box?.appendChild(w);
  bindPage(w, p);
  await page.render({
    canvas: c,
    viewport: vp,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  }).promise;
  return w;
}

export async function renderDocument(): Promise<void> {
  const gen = ++renderGen;
  const box = byId('pages');
  box.innerHTML = '';
  let first = true;
  for (const p of S.pord) {
    const el = await renderPage(p, box, null, gen);
    if (!el || gen !== renderGen) return;
    if (first) {
      first = false;
      drawItems();
      updatePageUi();
    }
  }
  drawItems();
  paintAll();
  updatePageUi();
}

/** Re-renders a single page in place, e.g. after it was rotated. */
export async function rerenderPage(p: number): Promise<void> {
  const el = pageEl(p);
  if (el) await renderPage(p, null, el, renderGen);
}

export function zoom(factor: number): void {
  S.scale = clamp(+(S.scale * factor).toFixed(2), 0.5, 3);
  if (S.pdf) void renderDocument();
  else ui();
}

/** Puts the page tools inside the page edge when there is no room beside it. */
export function fitPageTools(): void {
  const mr = byId('main').getBoundingClientRect();
  document.querySelectorAll<HTMLElement>('.pg').forEach((el) => {
    const r = el.getBoundingClientRect();
    el.classList.toggle('tin', r.right + 56 > mr.right - 12);
  });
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
  bindInk(w.querySelector<HTMLCanvasElement>('.ink')!, pi, toPage);
}
