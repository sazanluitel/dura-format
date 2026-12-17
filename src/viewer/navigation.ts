import { S } from '../state';
import { byId } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { pageEl, viewTop, zoomTo } from './viewer';
import { fitScale, parsePageInput, type FitMode } from './zoomMath';
import { currentPage, updatePageInfo } from '../ui/statusbar';
import { viewMode } from '../organize/view';

// Room the page layout keeps around a page: side padding (holds the page tools) and the page label above.
const SIDE_ROOM = 2 * 72;
const TOP_ROOM = 30 + 22;

/** Scrolls so page p (a page key) starts just below the toolbar. */
export function scrollToPage(p: number, offsetPt = 0): void {
  const el = pageEl(p);
  if (!el) return;
  const main = byId('main');
  main.scrollTop += el.getBoundingClientRect().top - viewTop() - 22 + offsetPt * S.scale;
  updatePageInfo();
}

/** Zooms to fit the current page in the view, then shows that page from its top. */
export function fit(mode: FitMode): void {
  if (!hasDocument() || viewMode() === 'grid') return;
  const p = currentPage();
  const size = p == null ? undefined : S.pages[p];
  if (p == null || !size) return;
  const main = byId('main');
  const bars =
    main.querySelector<HTMLElement>('.bar')!.offsetHeight +
    main.querySelector<HTMLElement>('.sbar')!.offsetHeight;
  const view = { w: main.clientWidth - SIDE_ROOM, h: main.clientHeight - bars - TOP_ROOM };
  zoomTo(fitScale(mode, size, view));
  scrollToPage(p);
}

let goToOpen = false;

function closeGoTo(): void {
  if (!goToOpen) return;
  goToOpen = false;
  byId('pgGo').hidden = true;
  byId('pgInfo').hidden = false;
}

/** Replaces "Page N of M" with a box to type a page number into (also Ctrl+G). */
export function openGoTo(): void {
  if (!hasDocument() || viewMode() === 'grid') return;
  const input = byId<HTMLInputElement>('pgGo');
  const p = currentPage();
  goToOpen = true;
  input.value = String(p == null ? 1 : S.pord.indexOf(p) + 1);
  byId('pgInfo').hidden = true;
  input.hidden = false;
  input.focus();
  input.select();
}

function initGoTo(): void {
  const input = byId<HTMLInputElement>('pgGo');
  byId('pgInfo').onclick = openGoTo;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const n = parsePageInput(input.value, S.pord.length);
      if (n == null) {
        input.select();
        return;
      }
      closeGoTo();
      scrollToPage(S.pord[n - 1]!);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeGoTo();
    }
  });
  input.addEventListener('blur', closeGoTo);
}

function initFitMenu(): void {
  const menu = byId('fitMenu');
  const btn = byId<HTMLButtonElement>('zFit');
  const close = () => {
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    if (!menu.hidden) return close();
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    menu.querySelector<HTMLButtonElement>('button')?.focus();
  };
  menu.onclick = (e) => {
    const mode = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-fit]')?.dataset.fit;
    if (!mode) return;
    close();
    fit(mode as FitMode);
  };
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      btn.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!byId('fitGrp').contains(e.target as Node)) close();
  });
}

const FIT_KEYS: Record<string, FitMode> = { '0': 'page', '1': 'actual', '2': 'width' };

/** Viewer shortcuts with Ctrl (or Cmd); returns true when the key was used. */
export function handleViewerKey(e: KeyboardEvent): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !hasDocument() || viewMode() === 'grid') return false;
  const mode = FIT_KEYS[e.key];
  if (mode && !e.shiftKey) {
    e.preventDefault();
    fit(mode);
    return true;
  }
  if (e.key.toLowerCase() === 'g') {
    e.preventDefault();
    openGoTo();
    return true;
  }
  return false;
}

export function initNavigation(): void {
  initGoTo();
  initFitMenu();
}
