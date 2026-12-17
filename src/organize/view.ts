import { S } from '../state';
import { duplicatePages, insertBlankPage } from '../pdftools/pages';
import { byId, toast } from '../ui/dom';
import { drawItems } from '../items/items';
import { setTool, updateSaveButton } from '../ui/toolbar';
import { hasDocument } from '../document/sources';
import { pageEl, viewTop } from '../viewer/viewer';
import { currentPage, updatePageInfo, updateZoomField } from '../ui/statusbar';
import { updateTextStatus } from '../document/textCheck';
import { deletePages, rotatePages } from '../pages/pageActions';
import {
  cancelDrag,
  clearSelection,
  hideGrid,
  initGrid,
  revealTile,
  selectAll,
  selectedPages,
  setSelection,
  showGrid,
  stepSelection,
} from './grid';
import { formatPageRanges, parsePageRanges } from './pageRanges';

export type ViewMode = 'single' | 'grid';

let mode: ViewMode = 'single';

export const viewMode = (): ViewMode => mode;

function scrollToPage(p: number): void {
  const el = pageEl(p);
  if (!el) return;
  const main = byId('main');
  main.scrollTop += el.getBoundingClientRect().top - viewTop() - 16;
}

/** Switches between the editor (one page under another) and the Multi page view (a grid of previews). */
export function setView(next: ViewMode, opts: { page?: number } = {}): void {
  if (next === mode) {
    if (next === 'single' && opts.page != null) scrollToPage(opts.page);
    updateViewUi();
    return;
  }
  if (next === 'grid' && !hasDocument()) return;
  const main = byId('main');
  if (next === 'grid') {
    const cur = currentPage();
    setTool('select');
    S.sel = null;
    drawItems();
    mode = 'grid';
    main.classList.add('grid');
    byId('pages').hidden = true;
    byId('grid').hidden = false;
    showGrid();
    if (cur != null) revealTile(cur, 'center');
    byId('grid').focus({ preventScroll: true });
  } else {
    const target = opts.page ?? selectedPages()[0] ?? null;
    hideGrid();
    mode = 'single';
    main.classList.remove('grid');
    byId('grid').hidden = true;
    byId('pages').hidden = false;
    if (target != null) scrollToPage(target);
  }
  updateViewUi();
}

/** Syncs the view switch, the page-action buttons and the selection box with the state. */
export function updateViewUi(): void {
  const grid = mode === 'grid';
  for (const [id, on] of [
    ['vSingle', !grid],
    ['vGrid', grid],
  ] as const) {
    const b = byId<HTMLButtonElement>(id);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = !hasDocument();
  }
  const sel = selectedPages();
  byId<HTMLButtonElement>('gRot').disabled = !sel.length;
  byId<HTMLButtonElement>('gDup').disabled = !sel.length;
  byId<HTMLButtonElement>('gBlank').disabled = !hasDocument();
  byId<HTMLButtonElement>('gDel').disabled = !sel.length || sel.length >= S.pord.length;
  const box = byId<HTMLInputElement>('pgSel');
  if (document.activeElement !== box) box.value = formatPageRanges(sel.map((p) => S.pord.indexOf(p)));
  updatePageInfo();
  updateTextStatus();
  updateZoomField();
  updateSaveButton();
}

function applySelectionBox(box: HTMLInputElement): void {
  if (!box.value.trim()) {
    clearSelection();
    return;
  }
  const r = parsePageRanges(box.value, S.pord.length);
  if (!r.ok) {
    toast(r.error);
    return;
  }
  setSelection(r.value.map((i) => S.pord[i]!));
  const first = selectedPages()[0];
  if (first != null) revealTile(first);
}

/** Keys of the Multi page view. Returns true when the key was used. */
export function handleGridKey(e: KeyboardEvent): boolean {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;
  if (mod && k.toLowerCase() === 'a') {
    selectAll();
  } else if (mod) {
    return false;
  } else if (k === 'Escape') {
    if (!cancelDrag()) clearSelection();
  } else if (k === 'Delete' || k === 'Backspace') {
    deletePages(selectedPages());
  } else if (k === 'ArrowLeft' || k === 'ArrowUp') {
    stepSelection(-1, e.shiftKey);
  } else if (k === 'ArrowRight' || k === 'ArrowDown') {
    stepSelection(1, e.shiftKey);
  } else if (k === 'Enter') {
    const p = selectedPages()[0];
    if (p == null) return false;
    setView('single', { page: p });
  } else {
    return false;
  }
  e.preventDefault();
  return true;
}

export function initViews(): void {
  initGrid({
    selectionChanged: updateViewUi,
    openPage: (p) => setView('single', { page: p }),
  });
  byId('vSingle').onclick = () => setView('single');
  byId('vGrid').onclick = () => setView('grid');
  byId('gRot').onclick = () => void rotatePages(selectedPages());
  byId('gDup').onclick = () => void duplicatePages(selectedPages());
  byId('gBlank').onclick = () => void insertBlankPage(selectedPages().at(-1) ?? null);
  byId('gDel').onclick = () => deletePages(selectedPages());
  const box = byId<HTMLInputElement>('pgSel');
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applySelectionBox(box);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      box.blur();
    }
  });
  // Leaving the box without Enter shows the current selection again.
  box.addEventListener('blur', () => updateViewUi());
  updateViewUi();
}
