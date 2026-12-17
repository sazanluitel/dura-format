import { S } from '../state';
import { byId } from '../ui/dom';
import { hasDocument, sourceList, type Source } from '../document/sources';
import { onDocumentChange } from '../events';
import { pageVersion, renderComposite, type CompositeJob } from '../render/composite';
import { onPanelChange, openPanel, openPanelId } from '../ui/shell';
import { currentPage } from '../ui/statusbar';
import { scrollToPage } from './navigation';
import { goToDest, openExternal, type PdfDest } from './links';

const OPEN_KEY = 'df-pages-panel';
const TAB_KEY = 'df-pages-tab';
// Thumbnails fit a box of this size in CSS pixels.
const BOX_W = 132;
const BOX_H = 176;
const MAX_JOBS = 2;

type Tab = 'thumbs' | 'marks';

interface Thumb {
  p: number;
  el: HTMLButtonElement;
  pg: HTMLElement;
  canvas: HTMLCanvasElement | null;
  job: CompositeJob | null;
  version: string;
}

const thumbs = new Map<number, Thumb>();
const visible = new Set<number>();
let observer: IntersectionObserver | null = null;
let running = 0;
let active = false;
let tab: Tab = 'thumbs';
let marksFor: readonly Source[] = [];

const scaleOf = (p: number): number => {
  const s = S.pages[p];
  return s ? Math.min(BOX_W / s.w, BOX_H / s.h) : BOX_W / 595;
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    console.warn('Could not read a panel setting', err);
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.warn('Could not remember a panel setting', err);
  }
}

function freeThumb(t: Thumb): void {
  t.job?.cancel();
  t.job = null;
  if (t.canvas) {
    t.canvas.width = t.canvas.height = 0;
    t.canvas.remove();
  }
  t.canvas = null;
  t.version = '';
  t.el.classList.remove('ready');
}

function sizeThumb(t: Thumb): void {
  const s = S.pages[t.p];
  if (!s) return;
  const k = scaleOf(t.p);
  t.pg.style.width = `${Math.round(s.w * k)}px`;
  t.pg.style.height = `${Math.round(s.h * k)}px`;
}

function buildThumb(p: number): Thumb {
  const el = document.createElement('button');
  el.className = 'pthumb';
  el.dataset.i = String(p);
  el.innerHTML = '<span class="ptpg"></span><span class="ptn"></span>';
  const t: Thumb = { p, el, pg: el.querySelector('.ptpg')!, canvas: null, job: null, version: '' };
  el.onclick = () => scrollToPage(p);
  sizeThumb(t);
  observer?.observe(el);
  return t;
}

/** Draws previews that are visible and out of date, a few at a time, in page order. */
function pump(): void {
  if (!active || tab !== 'thumbs') return;
  for (const p of S.pord) {
    if (running >= MAX_JOBS) return;
    const t = thumbs.get(p);
    if (!t || !visible.has(p) || t.job || t.version === pageVersion(p)) continue;
    draw(t);
  }
}

function draw(t: Thumb): void {
  const version = pageVersion(t.p);
  let job: CompositeJob;
  try {
    job = renderComposite(t.p, scaleOf(t.p));
  } catch (err) {
    console.error(`Could not draw a thumbnail of page ${t.p + 1}`, err);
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
      t.el.classList.add('ready');
    })
    .catch((err: unknown) => console.error(`Could not draw a thumbnail of page ${t.p + 1}`, err))
    .finally(() => {
      if (t.job === job) t.job = null;
      running--;
      pump();
    });
}

/** Brings the thumbnails in line with the page order, sizes and contents. */
function syncThumbs(): void {
  const list = byId('thumbList');
  const keep = new Set(S.pord);
  for (const [p, t] of thumbs)
    if (!keep.has(p)) {
      freeThumb(t);
      observer?.unobserve(t.el);
      t.el.remove();
      thumbs.delete(p);
      visible.delete(p);
    }
  let prev: Element | null = null;
  S.pord.forEach((p, i) => {
    let t = thumbs.get(p);
    if (!t) {
      t = buildThumb(p);
      thumbs.set(p, t);
    }
    sizeThumb(t);
    t.el.querySelector('.ptn')!.textContent = String(i + 1);
    t.el.title = `Page ${i + 1}`;
    const want: Element | null = prev ? prev.nextElementSibling : list.firstElementChild;
    if (want !== t.el) list.insertBefore(t.el, want);
    prev = t.el;
  });
  markCurrent();
  pump();
}

function clearThumbs(): void {
  for (const t of thumbs.values()) freeThumb(t);
  thumbs.clear();
  visible.clear();
  byId('thumbList').replaceChildren();
}

/** Highlights the page being read and keeps its thumbnail in view. */
function markCurrent(): void {
  if (!active || tab !== 'thumbs') return;
  const p = currentPage();
  for (const t of thumbs.values()) {
    const on = t.p === p;
    if (t.el.classList.contains('cur') !== on) t.el.classList.toggle('cur', on);
    if (on) t.el.setAttribute('aria-current', 'page');
    else t.el.removeAttribute('aria-current');
  }
  const t = p == null ? undefined : thumbs.get(p);
  if (t) {
    const box = byId('thumbList');
    const r = t.el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
  }
}

interface OutlineNode {
  title: string;
  dest: PdfDest;
  url?: string | null;
  items: OutlineNode[];
}

function outlineList(source: Source, nodes: OutlineNode[]): HTMLUListElement {
  const ul = document.createElement('ul');
  for (const n of nodes) {
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'mrow';
    const toggle = document.createElement('button');
    toggle.className = 'mtog';
    toggle.setAttribute('aria-label', 'Show or hide the bookmarks under this one');
    toggle.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
    const go = document.createElement('button');
    go.className = 'mgo';
    go.textContent = n.title || 'Untitled';
    go.title = n.title;
    go.onclick = () => {
      if (n.url) void openExternal(n.url);
      else if (n.dest) void goToDest(source, n.dest);
    };
    row.append(toggle, go);
    li.appendChild(row);
    if (n.items.length) {
      const sub = outlineList(source, n.items);
      sub.hidden = true;
      li.appendChild(sub);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.onclick = () => {
        sub.hidden = !sub.hidden;
        toggle.setAttribute('aria-expanded', String(!sub.hidden));
      };
    } else toggle.classList.add('leaf');
    ul.appendChild(li);
  }
  return ul;
}

/** Reads the bookmarks of every file in the document; files of a merge each get their own heading. */
async function buildMarks(): Promise<void> {
  const box = byId('markList');
  const sources = sourceList();
  if (marksFor.length === sources.length && marksFor.every((s, i) => s === sources[i])) return;
  marksFor = [...sources];
  const parts: HTMLElement[] = [];
  for (const source of sources) {
    let outline: OutlineNode[] | null = null;
    try {
      outline = (await source.pdf.getOutline()) as OutlineNode[] | null;
    } catch (err) {
      console.warn(`Could not read the bookmarks of ${source.name}`, err);
    }
    if (marksFor[0] !== sources[0]) return;
    if (!outline?.length) continue;
    if (sources.length > 1) {
      const h = document.createElement('h3');
      h.textContent = source.name;
      parts.push(h);
    }
    parts.push(outlineList(source, outline));
  }
  if (!parts.length) {
    const none = document.createElement('p');
    none.className = 'mnone';
    none.textContent = 'This PDF has no bookmarks.';
    parts.push(none);
  }
  box.replaceChildren(...parts);
}

function showTab(next: Tab): void {
  tab = next;
  write(TAB_KEY, next);
  byId('thumbList').hidden = next !== 'thumbs';
  byId('markList').hidden = next !== 'marks';
  for (const [id, t] of [
    ['tabThumbs', 'thumbs'],
    ['tabMarks', 'marks'],
  ] as const) {
    const b = byId(id);
    b.className = t === next ? 'on' : '';
    b.setAttribute('aria-selected', String(t === next));
  }
  if (!active) return;
  if (next === 'thumbs') syncThumbs();
  else void buildMarks();
}

function setActive(on: boolean): void {
  if (on === active) return;
  active = on;
  if (!on) {
    for (const t of thumbs.values()) freeThumb(t);
    return;
  }
  showTab(tab);
}

export function initSidePanel(): void {
  tab = read(TAB_KEY) === 'marks' ? 'marks' : 'thumbs';
  observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const p = Number((e.target as HTMLElement).dataset.i);
        if (e.isIntersecting) visible.add(p);
        else visible.delete(p);
      }
      pump();
    },
    { root: byId('thumbList'), rootMargin: '50% 0px' },
  );
  byId('tabThumbs').onclick = () => showTab('thumbs');
  byId('tabMarks').onclick = () => showTab('marks');
  showTab(tab);
  onPanelChange((panel) => {
    setActive(panel === 'pages' && hasDocument());
    if (hasDocument()) write(OPEN_KEY, panel === 'pages' ? '1' : '0');
  });
  onDocumentChange((kind) => {
    if (kind === 'open') {
      clearThumbs();
      marksFor = [];
      byId('markList').replaceChildren();
      // The panel comes back as the user left it last time.
      if (read(OPEN_KEY) === '1') openPanel('pages');
      setActive(openPanelId() === 'pages');
      if (active) showTab(tab);
      return;
    }
    if (active && tab === 'thumbs') syncThumbs();
    if (active && tab === 'marks') void buildMarks();
  });
  let raf = 0;
  byId('main').addEventListener(
    'scroll',
    () => {
      if (raf || !active) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        markCurrent();
      });
    },
    { passive: true },
  );
}
