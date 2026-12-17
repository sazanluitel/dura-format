import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { S } from '../state';
import { byId } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { onDocumentChange } from '../events';
import { viewMode } from '../organize/view';
import { currentPage, updatePageInfo } from '../ui/statusbar';
import { viewTop } from './viewer';
import { pageText } from './pageText';
import { onTextLayerReady, textLayerOf } from './overlays';
import { scrollToPage } from './navigation';
import { findAll, indexItems, matchSegments, normalizeQuery, type PageTextIndex } from './findText';

interface Match {
  p: number;
  start: number;
  end: number;
}

let open = false;
let query = '';
let matches: Match[] = [];
let cur = -1;
/** Bumped by every new search, so a slower older one stops when it notices. */
let run = 0;
let searching = false;
/** Page order the matches were found in; edits that keep it (drawing, placing) need no new search. */
let searchedOrder = '';
const indexes = new Map<number, Promise<{ index: PageTextIndex; strs: string[] }>>();
/** Pages whose text layer currently holds highlights, so they can be cleared. */
const marked = new Set<number>();
/** The match to scroll to once its page's text layer exists. */
let reveal: Match | null = null;

function indexOf(p: number): Promise<{ index: PageTextIndex; strs: string[] }> {
  let r = indexes.get(p);
  if (!r) {
    r = pageText(p).then((content) => {
      const items = content.items.filter((it): it is TextItem => 'str' in it);
      return { index: indexItems(items), strs: items.map((it) => it.str) };
    });
    r.catch(() => indexes.delete(p));
    indexes.set(p, r);
  }
  return r;
}

function showCount(): void {
  const el = byId('findCount');
  el.classList.toggle('none', !searching && !!query && !matches.length);
  if (!query) el.textContent = '';
  else if (searching) el.textContent = 'Searching';
  else if (!matches.length) el.textContent = 'No matches';
  else el.textContent = `${cur + 1} of ${matches.length}`;
  const none = searching || !matches.length;
  byId<HTMLButtonElement>('findPrev').disabled = none;
  byId<HTMLButtonElement>('findNext').disabled = none;
}

function clearMarks(p: number): void {
  const layer = textLayerOf(p);
  const idx = indexes.get(p);
  marked.delete(p);
  if (!layer || !idx) return;
  void idx.then(({ strs }) => {
    // Only text elements that were split into highlights need their plain text back.
    layer.divs.forEach((div, i) => {
      if (div.firstElementChild) div.textContent = strs[i] ?? '';
    });
  });
}

/** Rebuilds the highlights of page p from the current matches. */
async function markPage(p: number): Promise<void> {
  const layer = textLayerOf(p);
  if (!layer) return;
  const { index, strs } = await indexOf(p);
  if (textLayerOf(p)?.el !== layer.el) return;
  const onPage = matches.map((m, i) => ({ m, i })).filter(({ m }) => m.p === p);
  const parts = new Map<number, { from: number; to: number; cur: boolean }[]>();
  for (const { m, i } of onPage)
    for (const seg of matchSegments(index, m.start, m.end)) {
      const list = parts.get(seg.item) ?? [];
      list.push({ from: seg.from, to: seg.to, cur: i === cur });
      parts.set(seg.item, list);
    }
  layer.divs.forEach((div, item) => {
    const str = strs[item] ?? '';
    const ranges = parts.get(item);
    if (!ranges) {
      if (div.firstElementChild) div.textContent = str;
      return;
    }
    const nodes: Node[] = [];
    let at = 0;
    for (const r of ranges) {
      if (r.from > at) nodes.push(document.createTextNode(str.slice(at, r.from)));
      const mark = document.createElement('mark');
      if (r.cur) mark.className = 'cur';
      mark.textContent = str.slice(r.from, r.to);
      nodes.push(mark);
      at = r.to;
    }
    if (at < str.length) nodes.push(document.createTextNode(str.slice(at)));
    div.replaceChildren(...nodes);
  });
  if (onPage.length) marked.add(p);
  else marked.delete(p);
  if (reveal && reveal.p === p) {
    reveal = null;
    const mark = layer.el.querySelector<HTMLElement>('mark.cur');
    if (mark) revealMark(mark);
  }
}

/** Scrolls a match into view only if it is not already visible, placing it a third of the way down. */
function revealMark(mark: HTMLElement): void {
  const main = byId('main');
  const r = mark.getBoundingClientRect();
  const m = main.getBoundingClientRect();
  const top = viewTop();
  const bottom = main.querySelector<HTMLElement>('.sbar')!.getBoundingClientRect().top;
  const margin = 24;
  if (r.top < top + margin || r.bottom > bottom - margin)
    main.scrollTop += r.top - (top + (bottom - top) / 3);
  if (r.left < m.left + margin || r.right > m.right - margin)
    main.scrollLeft += r.left - (m.left + m.width / 3);
  updatePageInfo();
}

function markAll(): void {
  const pages = new Set([...marked, ...matches.map((m) => m.p)]);
  for (const p of pages) void markPage(p);
}

function goTo(i: number): void {
  if (!matches.length) return;
  cur = (i + matches.length) % matches.length;
  const m = matches[cur]!;
  reveal = m;
  showCount();
  // Bring the page near first; its text layer then appears (or is already there) and gets highlighted.
  if (!textLayerOf(m.p)) scrollToPage(m.p);
  markAll();
}

async function search(q: string): Promise<void> {
  const mine = ++run;
  query = normalizeQuery(q);
  for (const p of [...marked]) clearMarks(p);
  matches = [];
  cur = -1;
  reveal = null;
  if (!query || !hasDocument()) {
    searching = false;
    showCount();
    return;
  }
  searching = true;
  showCount();
  searchedOrder = S.pord.join();
  const found: Match[] = [];
  for (const p of [...S.pord]) {
    let index: PageTextIndex;
    try {
      ({ index } = await indexOf(p));
    } catch (err) {
      console.warn(`Could not search page ${p + 1}`, err);
      continue;
    }
    if (mine !== run) return;
    for (const [start, end] of findAll(index.text, query)) found.push({ p, start, end });
  }
  matches = found;
  searching = false;
  // Start at the first match on or after the page being read.
  const here = currentPage();
  const from = here == null ? 0 : S.pord.indexOf(here);
  const first = matches.findIndex((m) => S.pord.indexOf(m.p) >= from);
  if (matches.length) goTo(first < 0 ? 0 : first);
  else showCount();
}

let debounce: ReturnType<typeof setTimeout> | undefined;

export function openFind(): void {
  if (!hasDocument() || viewMode() === 'grid') return;
  open = true;
  byId('findBar').hidden = false;
  byId('bFind').setAttribute('aria-expanded', 'true');
  const input = byId<HTMLInputElement>('findQ');
  input.focus();
  input.select();
  // Selected text in the document is a likely thing to look for.
  const picked = getSelection()?.toString().trim();
  if (picked && picked.length < 100 && !picked.includes('\n')) {
    input.value = picked;
    void search(picked);
  }
}

export function closeFind(): void {
  if (!open) return;
  open = false;
  clearTimeout(debounce);
  run++;
  byId('findBar').hidden = true;
  byId('bFind').setAttribute('aria-expanded', 'false');
  for (const p of [...marked]) clearMarks(p);
  matches = [];
  query = '';
  cur = -1;
  reveal = null;
}

export function initFind(): void {
  const input = byId<HTMLInputElement>('findQ');
  byId('bFind').onclick = () => (open ? closeFind() : openFind());
  byId('findClose').onclick = closeFind;
  byId('findNext').onclick = () => goTo(cur + 1);
  byId('findPrev').onclick = () => goTo(cur - 1);
  input.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void search(input.value), 200);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeFind();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Enter right after typing searches at once instead of waiting for the pause.
      if (normalizeQuery(input.value) !== query) {
        clearTimeout(debounce);
        void search(input.value);
      } else goTo(cur + (e.shiftKey ? -1 : 1));
    }
  });
  onTextLayerReady((p) => {
    if (open && (matches.some((m) => m.p === p) || reveal?.p === p)) void markPage(p);
  });
  onDocumentChange((kind) => {
    if (kind === 'open') {
      indexes.clear();
      marked.clear();
      closeFind();
    } else if (open && query && S.pord.join() !== searchedOrder) {
      // Pages were deleted or moved: search again so the order and count are right.
      void search(input.value);
    }
  });
  showCount();
}
