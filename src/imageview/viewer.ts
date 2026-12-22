import { byId } from '../ui/dom';
import type { PickedFile } from '../platform';
import { sniffImage, type ImageKind } from './format';
import { formatExposure, formatTaken, readExif, type ExifInfo } from './exif';
import { clampPan, fitScale, stepScale, turned, wheelFactor, wrapIndex, zoomAt, type View } from './viewMath';
import { closePanel, imageShown, imageViewOpen, openPanelId, setHomeWanted, setImageView } from '../ui/shell';
import { ui } from '../ui/toolbar';
import { hasDocument } from '../document/sources';
import { hasUnsavedChanges } from '../document/unsaved';
import { platform } from '../platform';
import { folderOf, formatSize } from '../home/recent';
import { imageOpened, onDocumentOpened } from '../events';
import {
  aspectRatio,
  centredRect,
  clampRect,
  dragRect,
  flipRect,
  FULL,
  isFull,
  nudgeRect,
  turnRect,
  type Aspect,
  type CropRect,
  type Handle,
} from '../imagetools/crop';

interface Shown {
  url: string;
  kind: ImageKind;
  width: number;
  height: number;
  bytes: number;
  exif: ExifInfo | null;
}

const SLIDE_MS = 5000;
const IDLE_MS = 2000;
const THUMB_PX = 128;
const RECENT_THUMB_WIDTH = 176;
const MAX_THUMB_JOBS = 2;
const INFO_KEY = 'df-iv-info';
const STRIP_KEY = 'df-iv-strip';

const IMAGE_ICON =
  '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 9"/></svg>';

let set: PickedFile[] = [];
let setId = 0;
let index = 0;
// Bumped on every navigation, so a slow read or decode of an image left behind is dropped.
let token = 0;
let current: Shown | null = null;
let view: View = { scale: 1, x: 0, y: 0 };
// While true the image follows the window size; any zoom or pan by the user ends it.
let fitting = true;
let turns = 0;
let flipX = false;
let flipY = false;
let announced = false;
// Only the shown image and its neighbours are kept in memory.
const cache = new Map<number, Promise<Uint8Array>>();

let slideshow = false;
let paused = false;
let slideTimer: ReturnType<typeof setTimeout> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

let stripGen = 0;
let stripObserver: IntersectionObserver | null = null;
// Off unless asked for: the previews would show the other photos to anyone looking at the screen.
let stripWanted = false;
const thumbQueue: number[] = [];
let thumbJobs = 0;

const shown = (): boolean => imageShown(hasDocument());

// Before/after comparison: the compressed copy is shown right of a divider, over the original.
let compareUrl: string | null = null;
let split = 0.5;

// The crop in use (null: the whole picture) and, while the crop box is shown, the box being edited.
let crop: CropRect | null = null;
let cropping: { rect: CropRect; aspect: Aspect } | null = null;

export type ViewerChange = 'image' | 'view' | 'closed' | 'side' | 'crop';
const changeListeners = new Set<(c: ViewerChange) => void>();

/** Runs when another image is shown, it is turned or flipped, the viewer closes, or a side panel opens. */
export function onViewerChange(fn: (c: ViewerChange) => void): void {
  changeListeners.add(fn);
}

function changed(c: ViewerChange): void {
  for (const fn of changeListeners) {
    try {
      fn(c);
    } catch (err) {
      console.error('An image viewer listener failed', err);
    }
  }
}

export interface CurrentImage {
  /** Different for every shown image of every opened set. */
  key: string;
  source: PickedFile;
  index: number;
  read(): Promise<Uint8Array>;
  kind: ImageKind;
  width: number;
  height: number;
  turns: number;
  flipX: boolean;
  flipY: boolean;
  /** Part of the turned picture to keep; null = all of it. */
  crop: CropRect | null;
  /** The decoded picture on screen (used to draw SVGs, which the worker cannot decode). */
  element: HTMLImageElement;
  hasExif: boolean;
}

export function currentImage(): CurrentImage | null {
  const src = set[index];
  if (!current || !src) return null;
  const i = index;
  return {
    key: `${setId}:${i}`,
    source: src,
    index: i,
    read: () => bytesOf(i),
    kind: current.kind,
    width: current.width,
    height: current.height,
    turns,
    flipX,
    flipY,
    crop: crop ? { ...crop } : null,
    element: byId<HTMLImageElement>('ivImg'),
    hasExif: current.exif !== null,
  };
}

export const imageList = (): readonly PickedFile[] => set;

/** Shows `url` (a compressed copy) beside the original, split by a draggable line; null ends it. */
export function setCompare(url: string | null): void {
  compareUrl = url;
  const after = byId<HTMLImageElement>('ivAfter');
  if (url) after.src = url;
  else after.removeAttribute('src');
  layout();
}

function layoutCompare(tw: number, th: number, sw: number): void {
  const on = !!compareUrl && !!current && !slideshow && !cropping;
  byId('ivAfterWrap').hidden = !on;
  byId('ivSplit').hidden = !on;
  if (!on) return;
  const after = byId('ivAfter');
  // A cropped copy covers only the part it was cut from.
  const c = crop ?? FULL;
  const cx = (c.x + c.w / 2 - 0.5) * tw * view.scale;
  const cy = (c.y + c.h / 2 - 0.5) * th * view.scale;
  after.style.width = `${c.w * tw * view.scale}px`;
  after.style.height = `${c.h * th * view.scale}px`;
  after.style.transform = `translate(-50%, -50%) translate(${view.x + cx}px, ${view.y + cy}px)`;
  const x = Math.round(sw * split);
  byId('ivAfterWrap').style.clipPath = `inset(0 0 0 ${x}px)`;
  byId('ivSplit').style.left = `${x}px`;
}

function bytesOf(i: number): Promise<Uint8Array> {
  let p = cache.get(i);
  if (!p) {
    p = set[i]!.read();
    cache.set(i, p);
    p.catch(() => cache.delete(i));
  }
  for (const k of cache.keys()) if (Math.abs(k - index) > 1) cache.delete(k);
  return p;
}

function stageSize(): [number, number] {
  const r = byId('ivStage').getBoundingClientRect();
  return [r.width, r.height];
}

function layout(): void {
  const img = byId<HTMLImageElement>('ivImg');
  const check = byId('ivCheck');
  if (!current) {
    img.hidden = check.hidden = true;
    byId('ivZoom').textContent = '';
    byId('ivAfterWrap').hidden = byId('ivSplit').hidden = true;
    return;
  }
  img.hidden = check.hidden = false;
  const [sw, sh] = stageSize();
  const { width: w, height: h } = current;
  if (fitting) view = { scale: fitScale(w, h, turns, sw, sh, slideshow ? 0 : 24), x: 0, y: 0 };
  view = clampPan(view, w, h, turns, sw, sh);
  // Sized rather than scaled with a transform, so the browser resamples from the full image (sharper SVG too).
  img.style.width = `${w * view.scale}px`;
  img.style.height = `${h * view.scale}px`;
  // Flips come after the rotation, so they act on the screen's axes, as the buttons say.
  img.style.transform = `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1}) rotate(${turns * 90}deg)`;
  img.classList.toggle('pixels', view.scale >= 3);
  const [tw, th] = turned(w, h, turns);
  check.style.width = `${tw * view.scale}px`;
  check.style.height = `${th * view.scale}px`;
  check.style.transform = `translate(-50%, -50%) translate(${view.x}px, ${view.y}px)`;
  byId('ivStage').classList.toggle(
    'pan',
    !slideshow && (tw * view.scale > sw + 0.5 || th * view.scale > sh + 0.5),
  );
  byId('ivZoom').textContent = `${Math.round(view.scale * 100)}%`;
  layoutCompare(tw, th, sw);
  layoutCrop(tw, th, sw, sh);
}

/**
 * The crop box over the picture: with handles while cropping; without, to show what a crop in use keeps
 * (only while the Compress panel is open, where it applies).
 */
function layoutCrop(tw: number, th: number, sw: number, sh: number): void {
  const layer = byId('ivCrop');
  const r = cropping?.rect ?? (crop && sideOpen('edit') && !slideshow ? crop : null);
  layer.hidden = !r || !current;
  layer.classList.toggle('editing', !!cropping);
  if (!r || !current) return;
  const W = tw * view.scale;
  const H = th * view.scale;
  const left = sw / 2 + view.x - W / 2;
  const top = sh / 2 + view.y - H / 2;
  const box = byId('ivCropBox');
  box.style.left = `${left + r.x * W}px`;
  box.style.top = `${top + r.y * H}px`;
  box.style.width = `${r.w * W}px`;
  box.style.height = `${r.h * H}px`;
  const px = cropSizePx(r);
  byId('ivCropSize').textContent = px ? `${px[0]} × ${px[1]}` : '';
}

function shownSize(): [number, number] {
  return current ? turned(current.width, current.height, turns) : [0, 0];
}

function cropSizePx(r: CropRect): [number, number] | null {
  const [tw, th] = shownSize();
  if (!tw) return null;
  return [Math.max(1, Math.round(r.w * tw)), Math.max(1, Math.round(r.h * th))];
}

export interface CropState {
  /** The crop in use, in pixels of the turned picture; null = whole picture. */
  size: [number, number] | null;
  editing: boolean;
  aspect: Aspect;
}

export function cropState(): CropState {
  return {
    size: crop ? cropSizePx(crop) : null,
    editing: !!cropping,
    aspect: cropping?.aspect ?? 'free',
  };
}

/** Shows the crop box, starting from the crop in use or the whole picture; the view fits to it. */
export function startCrop(): void {
  if (!current || slideshow) return;
  cropping = { rect: crop ? { ...crop } : { ...FULL }, aspect: 'free' };
  fitting = true;
  layout();
  byId('ivCropBox').focus({ preventScroll: true });
  changed('crop');
}

export function setCropAspect(aspect: Aspect): void {
  if (!cropping || !current) return;
  const [tw, th] = shownSize();
  cropping = {
    aspect,
    rect: aspect === 'free' ? cropping.rect : centredRect(aspectRatio(aspect, tw, th), tw, th),
  };
  layout();
  changed('crop');
}

export function resetCropBox(): void {
  if (!cropping) return;
  cropping = { rect: { ...FULL }, aspect: 'free' };
  layout();
  changed('crop');
}

export function endCrop(apply: boolean): void {
  if (!cropping) return;
  const next = apply ? (isFull(cropping.rect) ? null : clampRect(cropping.rect)) : crop;
  cropping = null;
  const was = JSON.stringify(crop);
  crop = next;
  layout();
  changed('crop');
  if (JSON.stringify(crop) !== was) changed('view');
}

export function clearCrop(): void {
  cropping = null;
  if (!crop) return;
  crop = null;
  layout();
  changed('crop');
  changed('view');
}

function initCrop(): void {
  const box = byId('ivCropBox');
  let drag: { handle: Handle; x: number; y: number; start: CropRect; id: number } | null = null;
  box.addEventListener('pointerdown', (e) => {
    if (!cropping || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const handle = ((e.target as HTMLElement).dataset.h as Handle | undefined) ?? 'move';
    drag = { handle, x: e.clientX, y: e.clientY, start: { ...cropping.rect }, id: e.pointerId };
    box.setPointerCapture(e.pointerId);
    box.focus({ preventScroll: true });
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || !cropping || !current || e.pointerId !== drag.id) return;
    const [tw, th] = shownSize();
    const dx = (e.clientX - drag.x) / (tw * view.scale);
    const dy = (e.clientY - drag.y) / (th * view.scale);
    const ratio = aspectRatio(cropping.aspect, tw, th);
    cropping.rect = dragRect(drag.start, drag.handle, dx, dy, ratio, tw, th);
    layout();
  });
  const end = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    changed('crop');
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
}

/** Keys while the crop box is shown: arrows move it (Shift: further), Enter applies, Escape cancels. */
function cropKey(e: KeyboardEvent): boolean {
  if (!cropping) return false;
  if (e.key === 'Escape') endCrop(false);
  else if (e.key === 'Enter') endCrop(true);
  else if (e.key.startsWith('Arrow')) {
    const step = e.shiftKey ? 0.05 : 0.005;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    cropping.rect = nudgeRect(cropping.rect, dx, dy);
    layout();
  } else return false;
  return true;
}

function zoomTo(scale: number, px = 0, py = 0): void {
  if (!current) return;
  fitting = false;
  view = zoomAt(view, scale, px, py);
  layout();
}

function fit(): void {
  fitting = true;
  layout();
}

function rotate(by: 1 | -1): void {
  turns = (turns + by + 4) % 4;
  // The crop stays on the same part of the picture.
  if (crop) crop = turnRect(crop, by);
  if (cropping) cropping.rect = turnRect(cropping.rect, by);
  // A turned image usually needs a different fit; a zoomed one keeps its zoom.
  layout();
  if (crop || cropping) changed('crop');
  changed('view');
}

function flip(axis: 'x' | 'y'): void {
  if (axis === 'x') flipX = !flipX;
  else flipY = !flipY;
  if (crop) crop = flipRect(crop, axis);
  if (cropping) cropping.rect = flipRect(cropping.rect, axis);
  layout();
  if (crop || cropping) changed('crop');
  changed('view');
}

function updateChrome(): void {
  const src = set[index];
  byId('ivName').textContent = src?.name ?? '';
  byId('ivName').title = src?.origin?.path ?? src?.name ?? '';
  byId('ivPos').textContent = set.length > 1 ? `${index + 1} of ${set.length}` : '';
  byId<HTMLButtonElement>('ivPrev').disabled = index <= 0;
  byId<HTMLButtonElement>('ivNext').disabled = index >= set.length - 1;
  const strip = byId('ivStrip');
  strip.querySelectorAll<HTMLElement>('.ivthumb').forEach((b, i) => {
    const on = i === index;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

function row(dl: HTMLElement, label: string, value: string | undefined): void {
  if (!value) return;
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  dl.append(dt, dd);
}

function cameraName(e: ExifInfo): string | undefined {
  if (!e.model) return e.make;
  // Most cameras repeat the maker in the model ("Canon" + "Canon EOS R6").
  return e.make && !e.model.toLowerCase().startsWith(e.make.toLowerCase()) ? `${e.make} ${e.model}` : e.model;
}

function renderInfo(): void {
  const src = set[index];
  const dl = byId('ivMeta');
  dl.replaceChildren();
  if (!src) return;
  const size = current?.bytes ?? src.size;
  row(dl, 'Name', src.name);
  row(dl, 'Type', current?.kind.label);
  row(dl, 'Size', size !== undefined ? formatSize(size) : undefined);
  row(dl, 'Dimensions', current ? `${current.width} × ${current.height} px` : undefined);
  row(dl, 'Folder', folderOf(src.origin?.path));
  const e = current?.exif;
  if (e) {
    row(dl, 'Camera', cameraName(e));
    row(dl, 'Lens', e.lens);
    row(dl, 'Taken', e.taken ? formatTaken(e.taken) : undefined);
    row(dl, 'Exposure', e.exposure ? formatExposure(e.exposure) : undefined);
    row(dl, 'Aperture', e.fNumber ? `f/${Math.round(e.fNumber * 10) / 10}` : undefined);
    row(dl, 'ISO', e.iso ? String(e.iso) : undefined);
    row(dl, 'Focal length', e.focalLength ? `${Math.round(e.focalLength * 10) / 10} mm` : undefined);
    row(dl, 'Software', e.software);
  }
  // A photo's location is personal: it is shown only when asked for, every time.
  byId('ivGps').hidden = !e?.gps;
  byId('ivGpsShow').hidden = false;
  byId('ivGpsVal').hidden = true;
  byId('ivGpsVal').textContent = '';
  byId('ivFacts').textContent = current
    ? `${current.width} × ${current.height} · ${formatSize(current.bytes)} · ${current.kind.label}`
    : '';
}

function showGps(): void {
  const g = current?.exif?.gps;
  if (!g) return;
  const alt = g.alt !== undefined ? `, ${Math.round(g.alt)} m` : '';
  byId('ivGpsVal').textContent = `${g.lat.toFixed(5)}, ${g.lon.toFixed(5)}${alt}`;
  byId('ivGpsVal').hidden = false;
  byId('ivGpsShow').hidden = true;
}

export type SidePanel = 'info' | 'edit';

export const sideOpen = (which: SidePanel): boolean =>
  !byId(which === 'info' ? 'ivInfo' : 'ivEdit').hasAttribute('hidden');

/** One side panel at a time: Info or Compress and save. */
export function setSide(which: SidePanel | null): void {
  for (const [id, btn, name] of [
    ['ivInfo', 'ivInfoB', 'info'],
    ['ivEdit', 'ivEditB', 'edit'],
  ] as const) {
    const on = which === name;
    byId(id).hidden = !on;
    byId(btn).classList.toggle('on', on);
    byId(btn).setAttribute('aria-pressed', String(on));
  }
  if (which !== 'edit') {
    setCompare(null);
    // The crop box belongs to the Compress panel.
    if (cropping) endCrop(false);
  }
  try {
    localStorage.setItem(INFO_KEY, which === 'info' ? '1' : '0');
  } catch (err) {
    console.warn('Could not remember the Info panel setting', err);
  }
  layout();
  changed('side');
}

function setInfoOpen(on: boolean): void {
  setSide(on ? 'info' : null);
}

function release(): void {
  if (current) URL.revokeObjectURL(current.url);
  current = null;
  byId<HTMLImageElement>('ivImg').removeAttribute('src');
}

function fail(message: string, kind: ImageKind | null, bytes: number | undefined): void {
  release();
  setCompare(null);
  byId('ivMsg').textContent = message;
  byId('ivMsg').hidden = false;
  layout();
  renderInfo();
  if (kind)
    byId('ivFacts').textContent = [bytes !== undefined ? formatSize(bytes) : '', kind.label]
      .filter(Boolean)
      .join(' · ');
  schedule();
  changed('image');
}

async function recentThumb(img: HTMLImageElement, w: number, h: number): Promise<Blob | undefined> {
  const canvas = document.createElement('canvas');
  canvas.width = RECENT_THUMB_WIDTH;
  canvas.height = Math.max(1, Math.round((RECENT_THUMB_WIDTH * h) / w));
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  // JPEG has no transparency; white matches the paper-like previews of PDFs.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  canvas.width = canvas.height = 0;
  return blob ?? undefined;
}

function remember(src: PickedFile, img: HTMLImageElement, shownImg: Shown): void {
  recentThumb(img, shownImg.width, shownImg.height)
    .catch((err: unknown) => {
      console.warn('Could not draw a preview for the recent list', err);
      return undefined;
    })
    .then((thumb) =>
      imageOpened({
        file: { name: src.name, size: shownImg.bytes, origin: src.origin },
        width: shownImg.width,
        height: shownImg.height,
        thumb,
      }),
    )
    .catch((err: unknown) => console.error('Could not add the image to the recent list', err));
}

async function show(i: number): Promise<void> {
  const t = ++token;
  index = i;
  const src = set[i]!;
  setImageView(src.name);
  updateChrome();
  ui();
  clearTimeout(slideTimer);
  let bytes: Uint8Array;
  try {
    bytes = await bytesOf(i);
  } catch (err) {
    if (t !== token) return;
    console.error('Could not read an image', err);
    fail(`Could not read ${src.name}. It may have been moved or deleted.`, null, undefined);
    return;
  }
  if (t !== token) return;
  const kind = sniffImage(bytes);
  if (!kind) return fail(`${src.name} is not an image Dura Format can show.`, null, bytes.length);
  if (!kind.shows) return fail(`${kind.label} images cannot be shown yet.`, kind, bytes.length);

  // The type comes from the content, so an SVG is always drawn as an image: its scripts never run.
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: kind.mime }));
  const img = new Image();
  img.id = 'ivImg';
  img.alt = src.name;
  img.draggable = false;
  img.src = url;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(url);
    if (t !== token) return;
    console.warn('Could not decode an image', err);
    fail(`${src.name} could not be shown. The file may be damaged.`, kind, bytes.length);
    return;
  }
  if (t !== token) {
    URL.revokeObjectURL(url);
    return;
  }
  release();
  setCompare(null);
  byId('ivImg').replaceWith(img);
  byId('ivMsg').hidden = true;
  // An SVG without its own size reports 0; give it a size that can be zoomed from.
  const width = img.naturalWidth || 512;
  const height = img.naturalHeight || 512;
  let exif: ExifInfo | null = null;
  if (kind.mime === 'image/jpeg' || kind.mime === 'image/png' || kind.mime === 'image/webp')
    exif = readExif(bytes);
  current = { url, kind, width, height, bytes: bytes.length, exif };
  turns = 0;
  flipX = flipY = false;
  crop = null;
  cropping = null;
  fitting = true;
  layout();
  renderInfo();
  changed('image');
  changed('crop');
  if (!announced) {
    announced = true;
    remember(src, img, current);
  }
  // Read the neighbours ahead, so arrowing through a folder does not wait for the disk.
  for (const n of [i + 1, i - 1])
    if (n >= 0 && n < set.length)
      bytesOf(n).catch((err: unknown) => console.warn('Could not read ahead', err));
  schedule();
}

function go(by: number, wrap = false): void {
  if (!set.length) return;
  const next = wrap ? wrapIndex(index, by, set.length) : Math.max(0, Math.min(set.length - 1, index + by));
  if (next !== index) void show(next);
}

function pumpThumbs(gen: number): void {
  while (thumbJobs < MAX_THUMB_JOBS && thumbQueue.length) {
    const i = thumbQueue.shift()!;
    thumbJobs++;
    void drawThumb(i, gen).finally(() => {
      thumbJobs--;
      if (gen === stripGen) pumpThumbs(gen);
    });
  }
}

async function drawThumb(i: number, gen: number): Promise<void> {
  const src = set[i];
  if (!src) return;
  let url = '';
  try {
    const bytes = await (cache.get(i) ?? src.read());
    const kind = sniffImage(bytes);
    if (gen !== stripGen || !kind?.shows) return;
    url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: kind.mime }));
    const img = new Image();
    img.src = url;
    await img.decode();
    if (gen !== stripGen) return;
    const w = img.naturalWidth || THUMB_PX;
    const h = img.naturalHeight || THUMB_PX;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = THUMB_PX;
    // Fill the square, cropping the longer side, as photo filmstrips do.
    const s = Math.max(THUMB_PX / w, THUMB_PX / h);
    canvas.getContext('2d')?.drawImage(img, (THUMB_PX - w * s) / 2, (THUMB_PX - h * s) / 2, w * s, h * s);
    byId('ivStrip').children[i]?.replaceChildren(canvas);
  } catch (err) {
    console.warn(`Could not draw a preview of ${src.name}`, err);
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

function syncStripButton(): void {
  const b = byId('ivStripB');
  b.classList.toggle('on', stripWanted);
  b.setAttribute('aria-pressed', String(stripWanted));
  b.title = stripWanted ? 'Hide the other photos (T)' : 'Show the other photos as small previews (T)';
}

function setStripWanted(on: boolean): void {
  stripWanted = on;
  try {
    localStorage.setItem(STRIP_KEY, on ? '1' : '0');
  } catch (err) {
    console.warn('Could not remember the filmstrip setting', err);
  }
  syncStripButton();
  buildStrip();
  updateChrome();
}

function buildStrip(): void {
  const strip = byId('ivStrip');
  stripGen++;
  stripObserver?.disconnect();
  thumbQueue.length = 0;
  const several = set.length > 1;
  byId('ivStripB').hidden = !several;
  // Nothing is read or drawn while it is off, so no preview exists to be seen.
  strip.hidden = !several || !stripWanted;
  if (strip.hidden) {
    strip.replaceChildren();
    return;
  }
  const gen = stripGen;
  strip.replaceChildren(
    ...set.map((src, i) => {
      const b = document.createElement('button');
      b.className = 'ivthumb';
      b.setAttribute('role', 'option');
      b.title = src.name;
      b.setAttribute('aria-label', src.name);
      b.innerHTML = IMAGE_ICON;
      b.onclick = () => void show(i);
      return b;
    }),
  );
  stripObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        stripObserver?.unobserve(e.target);
        thumbQueue.push([...strip.children].indexOf(e.target));
      }
      pumpThumbs(gen);
    },
    { root: strip, rootMargin: '0px 300px' },
  );
  for (const b of strip.children) stripObserver.observe(b);
}

function schedule(): void {
  clearTimeout(slideTimer);
  if (slideshow && !paused && set.length > 1) slideTimer = setTimeout(() => go(1, true), SLIDE_MS);
}

function wake(): void {
  const iv = byId('iv');
  iv.classList.remove('idle');
  clearTimeout(idleTimer);
  if (slideshow) idleTimer = setTimeout(() => iv.classList.add('idle'), IDLE_MS);
}

async function startSlideshow(): Promise<void> {
  if (slideshow || !set.length) return;
  endCrop(false);
  slideshow = true;
  paused = false;
  const iv = byId('iv');
  iv.classList.add('show');
  try {
    await iv.requestFullscreen();
  } catch (err) {
    // Still a slideshow, in the window.
    console.warn('Full screen was refused', err);
  }
  fitting = true;
  layout();
  wake();
  schedule();
}

function stopSlideshow(): void {
  if (!slideshow) return;
  slideshow = false;
  clearTimeout(slideTimer);
  clearTimeout(idleTimer);
  byId('iv').classList.remove('show', 'idle');
  if (document.fullscreenElement === byId('iv'))
    document.exitFullscreen().catch((err: unknown) => console.warn('Could not leave full screen', err));
  fitting = true;
  layout();
}

/** Opens images in the viewer, over the PDF if one is open (it stays open). */
export function openImages(sources: PickedFile[], start = 0): void {
  if (!sources.length) return;
  stopSlideshow();
  release();
  cache.clear();
  set = sources;
  setId++;
  index = Math.max(0, Math.min(sources.length - 1, start));
  announced = false;
  setHomeWanted(false);
  // The Pages panel belongs to the PDF underneath.
  if (openPanelId() === 'pages') closePanel();
  buildStrip();
  void show(index);
  byId('ivStage').focus({ preventScroll: true });
}

/** The set the app was started to show (opened from the file manager); 0 when there is none. */
let aloneSetId = 0;

/**
 * The images just opened are why the app was started (opened from the file manager): closing them closes
 * the app, as a photo viewer does, instead of showing Home.
 */
export function markOpenedAlone(): void {
  if (imageViewOpen()) aloneSetId = setId;
}

/** The viewer's Close (button or Esc): the app too when it was started for these images. */
function closeByUser(): void {
  const quit = platform().closeApp;
  if (quit && aloneSetId === setId && !(hasDocument() && hasUnsavedChanges())) {
    aloneSetId = 0;
    // The app ends, so nothing is shown first; if it only hides (a screenshot editor is open), Home is next.
    void quit().then(closeImages, (err: unknown) => {
      console.error('Could not close the app', err);
      closeImages();
    });
    return;
  }
  closeImages();
}

export function closeImages(): void {
  if (!imageViewOpen()) return;
  stopSlideshow();
  token++;
  stripGen++;
  stripObserver?.disconnect();
  thumbQueue.length = 0;
  cache.clear();
  release();
  set = [];
  byId('ivStrip').replaceChildren();
  byId('ivMsg').hidden = true;
  setCompare(null);
  setImageView(null);
  ui();
  changed('closed');
}

const BLOCKED_WITH_MOD = new Set(['s', 'p', 'f', 'g', 'z', 'y', 'o']);

/**
 * Runs before every other key handler while the viewer is shown, so the PDF's shortcuts (tools, undo,
 * delete) never act on the hidden document.
 */
function onKey(e: KeyboardEvent): void {
  if (!shown()) return;
  const target = e.target as HTMLElement;
  if (target.closest('dialog') || target.matches('input,select,textarea') || target.isContentEditable) return;
  // The split line moves with arrows itself; a focused button takes Space and Enter as a click.
  if (target.closest('.ivsplit') || ((e.key === ' ' || e.key === 'Enter') && target.closest('button')))
    return;
  if (cropKey(e)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  e.stopImmediatePropagation();
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;
  const low = k.toLowerCase();
  let handled = true;
  if (k === 'Escape') {
    if (slideshow) stopSlideshow();
    else closeByUser();
  } else if (k === 'F5') {
    if (slideshow) stopSlideshow();
    else void startSlideshow();
  } else if (k === '+' || k === '=') zoomTo(stepScale(view.scale, 1));
  else if (k === '-' || k === '_') zoomTo(stepScale(view.scale, -1));
  else if (k === '0') fit();
  else if (k === '1') zoomTo(1);
  else if (mod) handled = BLOCKED_WITH_MOD.has(low);
  else if (k === 'ArrowRight' || k === 'PageDown') go(1, slideshow);
  else if (k === 'ArrowLeft' || k === 'PageUp') go(-1, slideshow);
  else if (k === 'Home') go(-index);
  else if (k === 'End') go(set.length);
  else if (k === ' ') {
    if (slideshow) {
      paused = !paused;
      schedule();
    } else go(1);
  } else if (low === 'r') rotate(e.shiftKey ? -1 : 1);
  else if (low === 'h') flip('x');
  else if (low === 'v') flip('y');
  else if (low === 'i') setInfoOpen(!sideOpen('info'));
  else if (low === 'c') byId('ivCropB').click();
  else if (low === 'm' && !slideshow) byId('ivMarkB').click();
  else if (low === 't' && !slideshow && set.length > 1) setStripWanted(!stripWanted);
  else handled = false;
  if (handled) e.preventDefault();
  if (slideshow) wake();
}

function initSplit(): void {
  const handle = byId('ivSplit');
  handle.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    const r = byId('ivStage').getBoundingClientRect();
    split = Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width));
    layout();
  });
  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    split = Math.min(0.98, Math.max(0.02, split + (e.key === 'ArrowLeft' ? -0.05 : 0.05)));
    layout();
  });
}

function initPointer(): void {
  const stage = byId('ivStage');
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchDist = 0;
  const centre = (x: number, y: number): [number, number] => {
    const r = stage.getBoundingClientRect();
    return [x - r.left - r.width / 2, y - r.top - r.height / 2];
  };
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  stage.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('.ivnav, .ivsplit, .ivcropbox')) return;
    if (slideshow) {
      if (e.button === 0) go(1, true);
      return;
    }
    if (e.button !== 0 || !current) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) pinchDist = spread();
    if (stage.classList.contains('pan')) stage.classList.add('panning');
  });
  stage.addEventListener('pointermove', (e) => {
    if (slideshow) wake();
    const last = pointers.get(e.pointerId);
    if (!last || !current) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, now);
    if (pointers.size >= 2) {
      const d = spread();
      if (pinchDist > 0 && d > 0) {
        const [a, b] = [...pointers.values()];
        const [cx, cy] = centre((a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        zoomTo(view.scale * (d / pinchDist), cx, cy);
      }
      pinchDist = d;
      return;
    }
    if (!stage.classList.contains('pan')) return;
    fitting = false;
    view = { ...view, x: view.x + now.x - last.x, y: view.y + now.y - last.y };
    layout();
  });
  const end = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (!pointers.size) stage.classList.remove('panning');
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('contextmenu', (e) => {
    if (!slideshow) return;
    e.preventDefault();
    go(-1, true);
  });
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (!current) return;
      if (slideshow) {
        if (Math.abs(e.deltaY) > 4) go(e.deltaY > 0 ? 1 : -1, true);
        return;
      }
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const [px, py] = centre(e.clientX, e.clientY);
      zoomTo(view.scale * wheelFactor(e.deltaY * unit), px, py);
    },
    { passive: false },
  );
  stage.addEventListener('dblclick', (e) => {
    if (!current || slideshow || (e.target as Element).closest('.ivnav')) return;
    const [px, py] = centre(e.clientX, e.clientY);
    if (!fitting) return fit();
    const [sw, sh] = stageSize();
    const f = fitScale(current.width, current.height, turns, sw, sh);
    zoomTo(f < 1 ? 1 : f * 2, px, py);
  });
}

export function initImageViewer(): void {
  const iv = byId('iv');
  byId('ivStage').tabIndex = -1;
  byId('ivClose').onclick = closeByUser;
  byId('ivPrev').onclick = () => go(-1);
  byId('ivNext').onclick = () => go(1);
  byId('ivRotL').onclick = () => rotate(-1);
  byId('ivRotR').onclick = () => rotate(1);
  byId('ivFlipH').onclick = () => flip('x');
  byId('ivFlipV').onclick = () => flip('y');
  byId('ivIn').onclick = () => zoomTo(stepScale(view.scale, 1));
  byId('ivOut').onclick = () => zoomTo(stepScale(view.scale, -1));
  byId('ivFit').onclick = fit;
  byId('ivActual').onclick = () => zoomTo(1);
  byId('ivShowB').onclick = () => void startSlideshow();
  byId('ivInfoB').onclick = () => setInfoOpen(!sideOpen('info'));
  byId('ivEditB').onclick = () => setSide(sideOpen('edit') ? null : 'edit');
  byId('ivEditClose').onclick = () => setSide(null);
  initSplit();
  initCrop();
  byId('ivCropB').onclick = () => {
    if (!sideOpen('edit')) setSide('edit');
    if (cropping) endCrop(true);
    else startCrop();
  };
  byId('ivInfoClose').onclick = () => setInfoOpen(false);
  try {
    stripWanted = localStorage.getItem(STRIP_KEY) === '1';
  } catch (err) {
    console.warn('Could not read the filmstrip setting', err);
  }
  syncStripButton();
  byId('ivStripB').onclick = () => setStripWanted(!stripWanted);
  byId('ivGpsShow').onclick = showGps;
  let infoWanted = false;
  try {
    infoWanted = localStorage.getItem(INFO_KEY) === '1';
  } catch (err) {
    console.warn('Could not read the Info panel setting', err);
  }
  byId('ivInfo').hidden = !infoWanted;
  byId('ivInfoB').classList.toggle('on', infoWanted);
  byId('ivInfoB').setAttribute('aria-pressed', String(infoWanted));
  initPointer();
  new ResizeObserver(() => layout()).observe(byId('ivStage'));
  // Capture on window runs before the document-level handlers of the PDF viewer.
  addEventListener('keydown', onKey, true);
  iv.addEventListener('pointermove', () => slideshow && wake());
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && slideshow) stopSlideshow();
  });
  // Opening a PDF shows it; the images make way.
  onDocumentOpened(() => closeImages());
  // A tool acts on the PDF, so leave the images first.
  byId('pnl-tools').addEventListener(
    'click',
    (e) => {
      if (shown() && (e.target as Element).closest('.tgrid button:not([data-images])')) closeImages();
    },
    true,
  );
}
