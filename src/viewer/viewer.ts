import { S, type Point } from '../state';
import { commit, history } from '../actions';
import { byId, hasDragType, toast } from '../ui/dom';
import { setTool, ui } from '../ui/toolbar';
import { addItem, drawItems } from '../items/items';
import { addText } from '../annotate/text';
import { paintAll } from '../annotate/ink';
import { forgetPointer, hideGhost, moveGhost, setPlace } from '../library/carry';
import { renderLib } from '../library/library';
import { pageAction, type PageAction } from '../pages/pageActions';
import type { OpenedFile } from '../platform';
import { PasswordException, PasswordResponses, type PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdf } from './pdfjs';
import { askPassword } from '../ui/password';
import { anchorScroll, clampScale } from './zoomMath';
import { updatePageInfo } from '../ui/statusbar';
import { documentChanged, documentOpened } from '../events';
import { setOpening } from '../ui/shell';
import {
  dropView,
  ensureView,
  getView,
  observePages,
  refreshNear,
  scheduleRefresh,
  resetViews,
} from './pageView';
import { addSource, clearSources, hasDocument, setMadeInApp, type Source } from '../document/sources';
import { isEncryptedPdf } from '../pdftools/qpdfArgs';
import { decryptPdf } from '../pdftools/qpdf';

const PRINT_ICON =
  '<path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/>';

const PAGE_TOOLS: Record<PageAction, [string, string]> = {
  del: ['Delete this page', '<path d="M6 6l12 12M18 6L6 18"/>'],
  up: ['Move page up', '<path d="M12 19V5M6 11l6-6 6 6"/>'],
  down: ['Move page down', '<path d="M12 5v14M6 13l6 6 6-6"/>'],
  rot: ['Rotate page 90°', '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>'],
  save: ['Save this page as a new PDF', '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'],
  print: ['Print this page', PRINT_ICON],
};
const PAGE_TOOL_ORDER: PageAction[] = ['del', 'up', 'down', 'rot', 'save', 'print'];

export const pageEl = (p: number): HTMLElement | null => getView(p)?.el ?? null;

const SKELETON = `<div class="sk" aria-hidden="true">${'<i></i>'.repeat(8)}</div>`;

/** Shows two placeholder pages while the first PDF loads; returns a function that undoes it. */
function showOpening(): () => void {
  const box = byId('pages');
  if (hasDocument()) return () => {}; // keep the current document visible until the new one is ready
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
  // Home makes way for the page placeholders while the first document loads.
  setOpening(true);
  ui();
  return () => {
    box.removeAttribute('aria-busy');
    if (box.querySelector('.pgs')) box.replaceChildren(...before);
  };
}

type LoadedFile = Omit<Source, 'id'>;

/** The user closed the password question: not an error, nothing to report. */
class OpenCancelled extends Error {}

/** Loads a PDF, asking for its password (again, if a wrong one was typed) when it has one. */
async function loadWithPassword(file: OpenedFile): Promise<{ pdf: PDFDocumentProxy; password?: string }> {
  let password: string | undefined;
  for (;;) {
    try {
      return { pdf: await loadPdf(file.bytes.slice(), password), password };
    } catch (err) {
      if (!(err instanceof PasswordException)) throw err;
      const wrong = err.code === PasswordResponses.INCORRECT_PASSWORD;
      const typed = await askPassword(file.name || 'This PDF', wrong);
      if (typed === null) throw new OpenCancelled(`${file.name} was not opened`);
      password = typed;
    }
  }
}

/**
 * pdf-lib cannot read encrypted PDFs, so an encrypted file is decrypted once with qpdf, using the password
 * the user just typed (held only for this call). If that fails the file still shows, but cannot be saved
 * as a PDF.
 */
async function savableBytes(
  file: OpenedFile,
  password: string | undefined,
): Promise<Pick<LoadedFile, 'bytes' | 'protection' | 'locked'>> {
  if (!isEncryptedPdf(file.bytes)) return { bytes: file.bytes };
  const protection = password === undefined ? 'owner' : 'password';
  try {
    return { bytes: await decryptPdf(file.bytes, password ?? ''), protection };
  } catch (err) {
    console.warn(`Could not decrypt ${file.name}; it can be viewed but not saved as a PDF`, err);
    return { bytes: file.bytes, protection, locked: true };
  }
}

async function loadFile(file: OpenedFile): Promise<LoadedFile> {
  const { pdf, password } = await loadWithPassword(file);
  try {
    // Page sizes are needed up front so every page gets a placeholder of the right size.
    const proxies = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
    const saved = await savableBytes(file, password);
    return { name: file.name || 'document.pdf', ...saved, pdf, proxies };
  } catch (e) {
    void pdf.loadingTask.destroy();
    throw e;
  }
}

/** Loads every file, or none: if one fails, the ones already loaded are closed again. */
async function loadFiles(files: OpenedFile[]): Promise<LoadedFile[]> {
  const loaded: LoadedFile[] = [];
  for (const f of files) {
    try {
      loaded.push(await loadFile(f));
    } catch (e) {
      for (const l of loaded) void l.pdf.loadingTask.destroy();
      if (e instanceof OpenCancelled) throw e;
      throw new OpenError(f.name, e);
    }
  }
  return loaded;
}

class OpenError extends Error {
  constructor(
    readonly fileName: string,
    cause: unknown,
  ) {
    super(`Could not open ${fileName}`, { cause });
  }
}

const pagesLabel = (n: number): string => `${n} page${n === 1 ? '' : 's'}`;

export async function openDocument(file: OpenedFile): Promise<void> {
  await openDocuments([file]);
}

export interface OpenOptions {
  /** With a document open, add the pages to it (one undo step) instead of replacing it. */
  append?: boolean;
  /** Where appended pages go, given their new keys; by default at the end. Runs before the undo step. */
  place?: (keys: number[]) => void;
  /** Toast after appending or opening, instead of "Added N pages" or "Opened N pages". */
  message?: string;
  /**
   * Made in the app rather than opened by the user (an image being marked up): not added to the recent
   * list, and other views are not told a file was opened.
   */
  made?: boolean;
}

/**
 * Opens one or more PDFs as a single document, pages in file order. With `append` and a document already
 * open, the pages are added to it instead. Resolves whether the files were opened.
 */
export async function openDocuments(files: OpenedFile[], opts: OpenOptions = {}): Promise<boolean> {
  if (!files.length) return false;
  const append = !!opts.append && hasDocument();
  const restore = append ? () => {} : showOpening();
  try {
    const loaded = await loadFiles(files);
    const total = loaded.reduce((n, l) => n + l.proxies.length, 0);
    if (append) {
      const keys = loaded.flatMap((l) => addSource(l));
      for (const p of keys) S.prot[p] = 0;
      if (opts.place) opts.place(keys);
      else S.pord.push(...keys);
      await renderDocument();
      commit();
      toast(opts.message ?? `Added ${pagesLabel(total)}`);
      return true;
    }
    const old = clearSources();
    S.pages = [];
    S.pord = [];
    S.prot = [];
    for (const l of loaded) S.pord.push(...addSource(l));
    for (const p of S.pord) S.prot[p] = 0;
    S.name = loaded[0]!.name;
    setMadeInApp(!!files[0]!.created);
    S.items = [];
    S.strokes = [];
    S.sel = null;
    history.reset();
    resetViews();
    for (const o of old) void o.pdf.loadingTask.destroy();
    byId('pages').replaceChildren();
    observePages();
    await renderDocument();
    renderLib();
    documentChanged('open');
    if (!opts.made) documentOpened(files);
    commit();
    toast(
      opts.message ??
        (files.length > 1
          ? `Opened ${pagesLabel(total)} from ${files.length} files`
          : `Opened ${pagesLabel(total)}`),
    );
    return true;
  } catch (e) {
    restore();
    if (e instanceof OpenCancelled) return false;
    console.error(e);
    toast(e instanceof OpenError && files.length > 1 ? e.message : 'Could not open this PDF');
    return false;
  } finally {
    byId('pages').removeAttribute('aria-busy');
    setOpening(false);
    ui();
  }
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
export async function renderDocument(opts: { deferRender?: boolean } = {}): Promise<void> {
  if (!hasDocument()) return;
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
  if (opts.deferRender) scheduleRefresh();
  else refreshNear();
}

/** Updates a page after its rotation changed. */
export async function rerenderPage(p: number): Promise<void> {
  if (!hasDocument()) return;
  ensureView(p, buildPageShell);
  refreshNear();
}

export function removePage(p: number): void {
  dropView(p);
}

/** Top edge of the visible document area (below the sticky toolbar). */
export function viewTop(): number {
  return byId('main').querySelector('.bar')!.getBoundingClientRect().bottom;
}

/**
 * The page whose box contains screen height y, or the nearest one. Pages are stacked in display order,
 * so a binary search keeps this cheap enough to run on every scroll frame of a long document.
 */
export function pageAtY(y: number): HTMLElement | null {
  const els = S.pord.map(pageEl).filter((el): el is HTMLElement => el != null);
  if (!els.length) return null;
  let lo = 0;
  let hi = els.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (els[mid]!.getBoundingClientRect().bottom < y) lo = mid + 1;
    else hi = mid;
  }
  const el = els[lo]!;
  const r = el.getBoundingClientRect();
  if (y >= r.top || lo === 0) return el;
  const prev = els[lo - 1]!;
  return y - prev.getBoundingClientRect().bottom < r.top - y ? prev : el;
}

/**
 * Sets the zoom. The screen point `at` (default: the top centre of the view) stays over the same spot of
 * the same page. With `continuous`, pages are only stretched until zooming pauses.
 */
export function zoomTo(scale: number, at?: { x: number; y: number }, continuous = false): void {
  const next = clampScale(scale);
  if (next === S.scale) return;
  S.scale = next;
  if (!hasDocument()) {
    ui();
    return;
  }
  const main = byId('main');
  const mr = main.getBoundingClientRect();
  const x = at?.x ?? mr.left + mr.width / 2;
  const y = at?.y ?? viewTop();
  const page = pageAtY(y);
  const before = page?.getBoundingClientRect();
  void renderDocument({ deferRender: continuous });
  if (page && before) {
    const { dx, dy } = anchorScroll(before, page.getBoundingClientRect(), x, y);
    main.scrollLeft += dx;
    main.scrollTop += dy;
  }
  ui();
}

export function zoom(factor: number): void {
  zoomTo(S.scale * factor);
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
  updatePageInfo();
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
  // Right-click places the last used image again; with none, the browser's menu opens as usual.
  w.oncontextmenu = (e) => {
    if ((e.target as HTMLElement).closest('.it,.ptools')) return;
    const id = S.lastUsed;
    if (!id || !S.a[id]?.out || S.tool !== 'select') return;
    e.preventDefault();
    addItem(id, pi, ...toPage(e));
  };
  w.onclick = (e) => {
    if ((e.target as HTMLElement).closest('.it,.ptools')) return;
    if (S.place) {
      const id = S.place;
      // Released first, so the page shows the placed copy (not the carried preview) once it is added.
      if (!S.placeKeep) setPlace(null);
      addItem(id, pi, ...toPage(e));
      S.lastUsed = id;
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
    if (hasDocument()) {
      observePages();
      refreshNear();
    }
  });
}
