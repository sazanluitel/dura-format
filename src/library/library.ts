import { hasDocument } from '../document/sources';
import { S, type Asset } from '../state';
import { defaultAssetSize, fitPreview, fromDisplayUnit, toDisplayUnit, unitFactor } from '../geometry';
import { commit } from '../actions';
import { ICONS, byId, hasDragType, toast } from '../ui/dom';
import { drawItems } from '../items/items';
import { moveGhost, setPlace } from './carry';
import { processImage } from './process';
import { openPanel } from '../ui/shell';
import {
  memoryImageStore,
  migrateLegacyLibrary,
  openImageStore,
  type ImageStore,
  type StoredImage,
} from './store';

let store: ImageStore = memoryImageStore();
let warnedStorage = false;

function warnStorage(err: unknown): void {
  console.error(err);
  if (warnedStorage) return;
  warnedStorage = true;
  const quota = err instanceof DOMException && err.name === 'QuotaExceededError';
  toast(
    quota ? 'Images are too large to remember for next time' : 'Images cannot be remembered in this browser',
  );
}

function persist(a: Asset): void {
  if (!a.blob) return;
  const rec: StoredImage = { id: a.id, name: a.name, blob: a.blob, w: a.w, h: a.h, pos: a.pos };
  store.put(rec).catch(warnStorage);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function renderSizePanel(): void {
  const e = S.edit ? S.a[S.edit] : undefined;
  const sp = byId('sizeP');
  sp.hidden = !e;
  if (!e) return;
  const [pw, ph] = fitPreview(e.w, e.h);
  const f = unitFactor(S.unit);
  const step = f === 10 ? 0.1 : 1;
  const u = S.unit;
  const val = (v: number | null) => (v == null ? '' : String(toDisplayUnit(v, S.unit)));
  sp.innerHTML = `<div class="spv">${e.out ? `<span class="box" style="width:${pw}px;height:${ph}px"><img src="${e.out}" alt=""></span>` : ''}</div>
      <div class="sbody"><div class="nm"></div>
      <div class="dims">
        <span class="fld" title="Width"><span class="lb">W</span><input type="number" id="iw" min="${1 / f}" max="${400 / f}" step="${step}" value="${val(e.w)}"><em>${u}</em></span>
        <span class="fld" title="Height"><span class="lb">H</span><input type="number" id="ih" min="${1 / f}" max="${400 / f}" step="${step}" value="${val(e.h)}"><em>${u}</em></span>
      </div></div>`;
  sp.querySelector('.nm')!.textContent = e.name;
  const live = () => {
    const [w, h] = fitPreview(e.w, e.h);
    const bx = sp.querySelector<HTMLElement>('.box');
    if (bx) {
      bx.style.width = `${w}px`;
      bx.style.height = `${h}px`;
    }
    persist(e);
    drawItems();
    moveGhost();
  };
  byId<HTMLInputElement>('iw').oninput = (ev) => {
    const v = fromDisplayUnit(+(ev.target as HTMLInputElement).value, S.unit);
    if (v > 0) {
      e.w = v;
      live();
    }
  };
  byId<HTMLInputElement>('ih').oninput = (ev) => {
    const v = fromDisplayUnit(+(ev.target as HTMLInputElement).value, S.unit);
    if (v > 0) {
      e.h = v;
      live();
    }
  };
}

export function renderLib(): void {
  const n = S.order.length;
  const q = S.q.toLowerCase();
  byId('libN').textContent = n ? String(n) : '';
  byId('upZone').hidden = n > 0;
  byId('bAdd').hidden = n === 0;
  byId('libQ').hidden = n <= 9;
  if (!S.edit || !S.a[S.edit]) S.edit = S.place || null;
  renderSizePanel();
  const ids = S.order.filter((id) => !q || S.a[id]!.name.toLowerCase().includes(q));
  const lib = byId('lib');
  lib.innerHTML =
    ids
      .map((id) => {
        const a = S.a[id]!;
        const cls = `tile${S.place === id ? ` act${S.placeKeep ? ' keep' : ''}` : ''}${S.edit === id && S.place !== id ? ' ed' : ''}`;
        return `<div class="${cls}" data-id="${escapeHtml(id)}" draggable="true">${a.out ? `<img src="${a.out}" alt="">` : '<span class="ld"></span>'}<button class="del" title="Remove">${ICONS.x}</button></div>`;
      })
      .join('') + (n && !ids.length ? '<p class="none">No images match.</p>' : '');
  lib.querySelectorAll<HTMLElement>('.tile').forEach((el) => {
    const id = el.dataset.id!;
    const a = S.a[id]!;
    el.title =
      a.name +
      (S.place !== id
        ? ' (click: place once, double-click: keep placing)'
        : S.placeKeep
          ? ' (kept active: click pages to place, Esc to stop)'
          : ' (active: click a page to place it once)');
    el.onclick = (ev) => {
      if ((ev.target as HTMLElement).closest('.del')) return;
      S.edit = id;
      // The second click of a double-click keeps the image active; a later single click releases it.
      if (ev.detail >= 2) setPlace(id, true);
      else setPlace(S.place === id ? null : id);
    };
    el.querySelector<HTMLElement>('.del')!.onclick = (ev) => {
      ev.stopPropagation();
      deleteAsset(id);
    };
    el.ondragstart = (ev) => {
      if (!a.out || !hasDocument() || !ev.dataTransfer) {
        ev.preventDefault();
        return;
      }
      ev.dataTransfer.setData('text/x-asset', id);
      ev.dataTransfer.effectAllowed = 'copy';
    };
  });
}

const newId = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const nextPos = () => Math.max(-1, ...Object.values(S.a).map((a) => a.pos)) + 1;

export function addFiles(files: FileList | File[]): void {
  const imgs = [...files].filter((f) => /^image\//.test(f.type));
  if (!imgs.length) return;
  let last: string | null = null;
  for (const f of imgs) {
    const id = newId();
    last = id;
    S.a[id] = {
      id,
      name: f.name.replace(/\.[^.]+$/, ''),
      blob: f,
      out: null,
      w: null,
      h: null,
      ratio: 1,
      pos: nextPos(),
    };
    S.order.push(id);
    void processAsset(id);
  }
  S.edit = last;
  renderLib();
  // New images are only useful if the user can see them, so bring their panel up.
  openPanel('sign');
}

export function deleteAsset(id: string): void {
  if (S.place === id) setPlace(null);
  if (S.lastUsed === id) S.lastUsed = null;
  if (S.edit === id) S.edit = null;
  const had = S.items.some((i) => i.kind === 'img' && i.t === id);
  delete S.a[id];
  S.order = S.order.filter((x) => x !== id);
  S.items = S.items.filter((i) => !(i.kind === 'img' && i.t === id));
  store.remove(id).catch(warnStorage);
  renderLib();
  drawItems();
  if (had) commit();
}

async function processAsset(id: string): Promise<void> {
  const a = S.a[id];
  if (!a?.blob) return;
  let res: { out: string; ratio: number };
  try {
    res = await processImage(a.blob);
  } catch (err) {
    console.error(err);
    if (S.a[id] !== a) return;
    toast(`Could not read ${a.name}`);
    deleteAsset(id);
    return;
  }
  if (S.a[id] !== a) return; // deleted while loading
  a.out = res.out;
  a.ratio = res.ratio;
  if (a.w == null || a.h == null) {
    const d = defaultAssetSize(a.ratio);
    a.w = d.w;
    a.h = d.h;
  }
  persist(a);
  renderLib();
  drawItems();
  // Refreshes the carried preview if this image is active (uploads are never made active by themselves).
  if (S.place === id) setPlace(id, S.placeKeep);
}

/** Opens the image store, migrates the old localStorage library once, and loads saved images. */
export async function initLibrary(): Promise<void> {
  try {
    store = await openImageStore();
  } catch (err) {
    warnStorage(err);
    return;
  }
  try {
    await migrateLegacyLibrary(store, localStorage);
  } catch (err) {
    console.error('Could not migrate the old image library', err);
  }
  let saved: StoredImage[] = [];
  try {
    saved = await store.list();
  } catch (err) {
    warnStorage(err);
  }
  for (const o of saved) {
    if (S.a[o.id]) continue;
    S.a[o.id] = { id: o.id, name: o.name, blob: o.blob, out: null, w: o.w, h: o.h, ratio: 1, pos: o.pos };
    S.order.push(o.id);
  }
  renderLib();
  for (const o of saved) void processAsset(o.id);
}

export function initLibraryUi(): void {
  byId<HTMLInputElement>('fImg').onchange = (e) => {
    const input = e.target as HTMLInputElement;
    if (input.files) addFiles(input.files);
    input.value = '';
  };
  byId<HTMLInputElement>('libQ').oninput = (e) => {
    S.q = (e.target as HTMLInputElement).value;
    renderLib();
  };
  const allowFiles = (e: DragEvent) => {
    if (hasDragType(e, 'Files')) e.preventDefault();
  };
  byId('bAdd').ondragover = allowFiles;
  byId('lib').ondragover = allowFiles;
}
