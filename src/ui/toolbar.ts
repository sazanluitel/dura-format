import { hasDocument, isMadeInApp } from '../document/sources';
import { COLORS, S, isDrawTool, selectedItem, type FontKey, type TextItem, type Tool } from '../state';
import { clamp } from '../geometry';
import { commit, history, redo, undo } from '../actions';
import { byId, toast } from './dom';
import { updateCursor } from '../annotate/cursors';
import { paintAll } from '../annotate/ink';
import { clearAll, copySelectedToAllPages, deleteItem, drawItems } from '../items/items';
import { setPlace } from '../library/carry';
import { renderLib } from '../library/library';
import { openDocument } from '../viewer/viewer';
import { updateViewUi, viewMode } from '../organize/view';
import { selectedPages } from '../organize/grid';
import { openSaveSelected } from '../organize/saveSelected';
import { isPrinting, printPages } from '../export/printPdf';
import { savePagesAsImages, type ImageFormat } from '../convert/pagesToImages';
import { buildPdf, fromPasswordFile, signedFileName } from '../export/exportPdf';
import { platform } from '../platform';
import { markSaved } from '../document/unsaved';
import {
  appMode,
  currentView,
  homeShown,
  imageShown,
  isAnnotateOpen,
  setAnnotateOpen,
  syncAnnotate,
  syncHome,
} from './shell';
import { editingImage, editingName, saveEditedImage } from '../imageedit/edit';

const UNIT_KEY = 'ss-unit';

export function setTool(t: Tool): void {
  S.tool = t;
  // Picking a tool (also by keyboard) keeps the annotation tools on screen until the user hides them.
  if (t !== 'select') setAnnotateOpen(true);
  if (S.place) setPlace(null);
  if (t !== 'select' && S.sel) {
    S.sel = null;
    drawItems();
  }
  byId('pages').className = isDrawTool(t) ? 'draw' : t === 'text' ? 'text' : '';
  ui();
}

/** Syncs every toolbar and sidebar control with the state. */
export function ui(): void {
  updateCursor();
  const n = S.items.length + S.strokes.length;
  const it = selectedItem();
  const txt = it?.kind === 'text' ? it : null;
  byId('cnt').textContent = '';
  byId<HTMLButtonElement>('bSave').disabled = !hasDocument() || saveBusy;
  byId<HTMLButtonElement>('bSaveMore').disabled = !hasDocument() || saveBusy;
  updateSaveButton();
  byId<HTMLButtonElement>('bPrint').disabled = !hasDocument() || isPrinting();
  byId<HTMLButtonElement>('bClear').disabled = !n;
  byId<HTMLButtonElement>('bUndo').disabled = !history.canUndo;
  byId<HTMLButtonElement>('bRedo').disabled = !history.canRedo;
  byId('selAct').hidden = !it;
  updateViewUi();
  const marking = editingImage();
  const docName = hasDocument() ? (editingName() ?? S.name) : 'Dura Format';
  byId('docName').textContent = docName;
  byId('docName').title = docName;
  document.title = hasDocument() ? `${docName} - Dura Format` : 'Dura Format';
  syncHome(hasDocument(), docName);
  const image = imageShown(hasDocument());
  if (image) document.title = `${byId('ivName').textContent ?? ''} - Dura Format`;
  document.body.dataset.mode = appMode(currentView(hasDocument()), marking);
  byId('bBackImg').hidden = !marking || image;
  byId<HTMLButtonElement>('rPages').disabled = !hasDocument() || image;
  // In the image viewer the button is enabled: it starts marking up the shown image.
  syncAnnotate(
    isAnnotateOpen() || S.tool !== 'select' || !!txt,
    image || (hasDocument() && viewMode() !== 'grid' && !homeShown(hasDocument())),
  );
  byId('u-mm').className = S.unit === 'mm' ? 'on' : '';
  byId('u-cm').className = S.unit === 'cm' ? 'on' : '';
  document
    .querySelectorAll<HTMLElement>('#tools button')
    .forEach((b) => b.classList.toggle('on', b.dataset.t === S.tool));
  const col = txt ? txt.color : S.color;
  document
    .querySelectorAll<HTMLElement>('#cols button')
    .forEach((b) => b.classList.toggle('on', (b.dataset.c ?? '').toLowerCase() === col.toLowerCase()));
  const preset = COLORS.includes(col.toLowerCase());
  byId<HTMLInputElement>('cPick').value = col;
  byId('cpk').classList.toggle('on', !preset);
  byId('cpk').style.background = preset ? '' : col;
  const drawing = isDrawTool(S.tool);
  byId('gSize').hidden = !drawing;
  byId('cols').hidden = S.tool === 'eraser';
  if (isDrawTool(S.tool)) {
    byId<HTMLInputElement>('sz').value = String(S.sz[S.tool]);
    byId('szV').textContent = `${S.sz[S.tool]} pt`;
  }
  byId('gText').hidden = !(S.tool === 'text' || txt);
  const tSize = byId<HTMLInputElement>('tSize');
  if (document.activeElement !== tSize) tSize.value = String(Math.round(txt ? txt.fs : S.fs));
  byId<HTMLSelectElement>('tFont').value = txt ? txt.font : S.font;
  byId('tBold').classList.toggle('on', txt ? !!txt.bold : S.bold);
}

function applyToSelectedText(fn: (it: TextItem) => void): void {
  const it = selectedItem();
  if (it?.kind === 'text') {
    fn(it);
    drawItems();
    commit();
  }
}

function setColor(c: string): void {
  S.color = c;
  applyToSelectedText((it) => (it.color = c));
  ui();
}

function setUnit(u: 'mm' | 'cm'): void {
  S.unit = u;
  try {
    localStorage.setItem(UNIT_KEY, u);
  } catch (err) {
    console.warn('Could not remember the unit', err);
  }
  renderLib();
  ui();
}

export function loadUnit(): void {
  try {
    if (localStorage.getItem(UNIT_KEY) === 'cm') S.unit = 'cm';
  } catch (err) {
    console.warn('Could not read the saved unit', err);
  }
}

export async function openFromPicker(): Promise<void> {
  try {
    const f = await platform().openPdf();
    if (f) await openDocument(f);
  } catch (err) {
    console.error(err);
    toast('Could not open this PDF');
  }
}

let saveBusy = false;

/** In Multi page view with pages selected, Save saves just those pages; the label says so. */
const pagesToSave = (): number => (viewMode() === 'grid' ? selectedPages().length : 0);

export function updateSaveButton(): void {
  const n = pagesToSave();
  byId('bPrint').title = n
    ? `Print the ${n === 1 ? 'selected page' : `${n} selected pages`}`
    : 'Print all pages';
  if (saveBusy) return;
  const b = byId<HTMLButtonElement>('bSave');
  // A file opened from disk is already saved: Save always writes a new copy, so it is called Save as.
  byId('bSaveLbl').textContent = n
    ? `Save ${n} page${n === 1 ? '' : 's'}`
    : hasDocument() && !isMadeInApp()
      ? 'Save as'
      : 'Save';
  b.title = n
    ? `Save the ${n === 1 ? 'selected page' : `${n} selected pages`} as a new PDF. Your original PDF is not changed.`
    : editingImage()
      ? 'Save the marked-up image as a new file. Your original image is not changed.'
      : 'Save a signed copy as a new file. Your original PDF is not changed.';
}

/** Runs a save with the Save button showing progress; one at a time. */
export async function runSave(task: () => Promise<void>): Promise<void> {
  if (saveBusy) return;
  const b = byId<HTMLButtonElement>('bSave');
  saveBusy = true;
  b.disabled = true;
  byId<HTMLButtonElement>('bSaveMore').disabled = true;
  byId('bSaveLbl').textContent = 'Saving…';
  try {
    await task();
  } catch (e) {
    console.error(e);
    toast(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    saveBusy = false;
    b.disabled = !hasDocument();
    byId<HTMLButtonElement>('bSaveMore').disabled = !hasDocument();
    updateSaveButton();
  }
}

function save(): void {
  if (editingImage()) saveEditedImage();
  else savePdf();
}

function savePdf(): void {
  if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
  if (pagesToSave()) {
    openSaveSelected();
    return;
  }
  void runSave(async () => {
    const saved = await platform().saveCopy(await buildPdf(), signedFileName(S.name));
    if (!saved) return;
    markSaved();
    toast(
      fromPasswordFile()
        ? `Saved a signed copy without the password: ${saved}. Use Protect PDF to add one.`
        : `Saved a signed copy: ${saved}`,
    );
  });
}

/** Pages a whole-document action works on: the selection in Multi page view, otherwise every page. */
export const targetPages = (): number[] => (pagesToSave() ? selectedPages() : [...S.pord]);

function saveAsImages(format: ImageFormat): void {
  // A marked-up image is saved at its own size, not as a 200 dpi page picture.
  if (editingImage()) {
    saveEditedImage(format === 'jpg' ? 'jpeg' : 'png');
    return;
  }
  if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
  const pages = targetPages();
  void runSave(() => savePagesAsImages(pages, format));
}

/** The arrow beside Save opens a small menu: Save as PDF (same as Save), JPG or PNG. */
function initSaveMenu(): void {
  const menu = byId('saveMenu');
  const more = byId<HTMLButtonElement>('bSaveMore');
  const close = (focusButton = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    more.setAttribute('aria-expanded', 'false');
    if (focusButton) more.focus();
  };
  more.onclick = (e) => {
    e.stopPropagation();
    if (!menu.hidden) return close();
    menu.hidden = false;
    more.setAttribute('aria-expanded', 'true');
    menu.querySelector<HTMLButtonElement>('button')?.focus();
  };
  menu.onclick = (e) => {
    const f = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-f]')?.dataset.f;
    if (!f) return;
    close();
    if (f === 'pdf') savePdf();
    else saveAsImages(f as ImageFormat);
  };
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      next?.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!byId('saveGrp').contains(e.target as Node)) close();
  });
}

export function initToolbar(): void {
  byId('tools').onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (b?.dataset.t) setTool(b.dataset.t as Tool);
  };
  byId('cols').innerHTML =
    COLORS.map((c) => `<button data-c="${c}" style="background:${c}" title="Colour"></button>`).join('') +
    '<label class="cpk" id="cpk" title="Custom colour"><input type="color" id="cPick"></label>';
  byId('cols').onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (b?.dataset.c) setColor(b.dataset.c);
  };
  const pick = byId<HTMLInputElement>('cPick');
  pick.oninput = () => {
    S.color = pick.value;
    const it = selectedItem();
    if (it?.kind === 'text') {
      it.color = S.color;
      drawItems();
    }
    ui();
  };
  pick.onchange = () => {
    if (selectedItem()?.kind === 'text') commit();
  };
  const sz = byId<HTMLInputElement>('sz');
  sz.oninput = () => {
    if (isDrawTool(S.tool)) S.sz[S.tool] = +sz.value;
    byId('szV').textContent = `${sz.value} pt`;
    updateCursor();
  };
  const tSize = byId<HTMLInputElement>('tSize');
  tSize.onchange = () => {
    const v = clamp(+tSize.value || 14, 4, 144);
    S.fs = v;
    applyToSelectedText((it) => (it.fs = v));
  };
  const tFont = byId<HTMLSelectElement>('tFont');
  tFont.onchange = () => {
    S.font = tFont.value as FontKey;
    applyToSelectedText((it) => (it.font = S.font));
  };
  byId('tBold').onclick = () => {
    if (selectedItem()?.kind === 'text') applyToSelectedText((i) => (i.bold = !i.bold));
    else S.bold = !S.bold;
    ui();
  };
  byId('bUndo').onclick = undo;
  byId('rAnnot').onclick = () => {
    const on = !(isAnnotateOpen() || S.tool !== 'select');
    setAnnotateOpen(on);
    if (!on && S.tool !== 'select') setTool('select');
    else ui();
  };
  byId('bRedo').onclick = redo;
  byId('bDel').onclick = () => {
    if (S.sel != null) deleteItem(S.sel);
  };
  byId('bAll').onclick = copySelectedToAllPages;
  byId('bClear').onclick = () => {
    clearAll();
    drawItems();
    paintAll();
    commit();
    toast('Cleared. Use Undo to bring it back.');
  };
  byId('u-mm').onclick = () => setUnit('mm');
  byId('u-cm').onclick = () => setUnit('cm');
  byId('bSave').onclick = save;
  initSaveMenu();
  byId('bPrint').onclick = () => void printPages(targetPages());
}
