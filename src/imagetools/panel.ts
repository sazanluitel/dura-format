import { byId, toast } from '../ui/dom';
import { platform, sinkFor } from '../platform';
import { sniffImage } from '../imageview/format';
import {
  clearCrop,
  cropState,
  currentImage,
  endCrop,
  imageList,
  onViewerChange,
  openImages,
  resetCropBox,
  setCompare,
  setCropAspect,
  setSide,
  sideOpen,
  startCrop,
  type CurrentImage,
} from '../imageview/viewer';
import { cropPixels, type Aspect } from './crop';
import { turned } from '../imageview/viewMath';
import { imageShown } from '../ui/shell';
import { hasDocument } from '../document/sources';
import { pickedFrom } from '../document/openFiles';
import { backToImages } from '../imageedit/edit';
import { formatSize } from '../home/recent';
import {
  EncodeCancelled,
  encodeImage,
  forgetDecoded,
  stopEncoding,
  type EncodeJob,
  type EncodeResult,
} from './client';
import {
  DEFAULT_SETTINGS,
  LABEL,
  MAX_SIDE,
  isLossy,
  outputName,
  outputSize,
  parseSettings,
  parseTarget,
  resolveFormat,
  sizeChange,
  type OutFormat,
  type ToolSettings,
} from './options';
import { Cancelled, fitToTarget } from './target';
import { stripMetadata } from './strip';

const STORE_KEY = 'df-imgtools';
const DEBOUNCE_MS = 250;

interface Produced {
  r: EncodeResult;
  format: OutFormat;
  quality: number;
  scale: number;
  fits: boolean;
}

type Job = Omit<EncodeJob, 'resize' | 'scale' | 'format' | 'quality'>;

let settings: ToolSettings = loadSettings();
// Bumped by every change: work for older settings or another picture stops at its next step.
let gen = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let result: { sig: string; out: Produced; originalSize: number } | null = null;
let resultUrl: string | null = null;
let saving = false;
let stopRequested = false;

function loadSettings(): ToolSettings {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return parseSettings(raw ? JSON.parse(raw) : null);
  } catch (err) {
    console.warn('Image tool settings were unreadable; using the defaults', err);
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('Could not remember the image tool settings', err);
  }
}

const panelShown = (): boolean => imageShown(hasDocument()) && sideOpen('edit');

const signature = (cur: CurrentImage): string =>
  JSON.stringify([cur.key, cur.turns, cur.flipX, cur.flipY, cur.crop, settings]);

/** Long side of the copy before any resize: the crop's, when there is one. */
function keptLongSide(cur: CurrentImage): number {
  const [tw, th] = turned(cur.width, cur.height, cur.turns);
  if (!cur.crop) return Math.max(tw, th);
  const c = cropPixels(cur.crop, tw, th);
  return Math.max(c.w, c.h);
}

/** SVG cannot be decoded in a worker: draw it here, at the size the copy will have. */
function svgPixels(el: HTMLImageElement, w: number, h: number): ImageData {
  const [ow, oh] = outputSize(
    w,
    h,
    settings.resize === 'none' ? { ...settings, resize: 'long', long: Math.max(w, h) } : settings,
  );
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(MAX_SIDE, ow);
  canvas.height = Math.min(MAX_SIDE, oh);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This computer cannot draw the picture');
  ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return data;
}

async function svgPixelsFromBytes(bytes: Uint8Array): Promise<ImageData> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return svgPixels(img, img.naturalWidth || 512, img.naturalHeight || 512);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function jobFor(cur: CurrentImage): Promise<Job> {
  const svg = cur.kind.mime === 'image/svg+xml';
  return {
    sourceKey: cur.key,
    mime: cur.kind.mime,
    bytes: svg ? undefined : await cur.read(),
    pixels: svg ? svgPixels(cur.element, cur.width, cur.height) : undefined,
    turns: cur.turns,
    flipX: cur.flipX,
    flipY: cur.flipY,
    crop: cur.crop ?? undefined,
  };
}

async function produce(
  job: Job,
  s: ToolSettings,
  cancelled: () => boolean,
  longSide?: number,
  progress?: (step: number) => void,
): Promise<Produced> {
  const format = resolveFormat(s.format, job.mime);
  const resize = { resize: s.resize, long: s.long, percent: s.percent };
  const encode = (quality: number, scale: number) => {
    if (cancelled()) throw new Cancelled();
    return encodeImage({ ...job, resize, scale, format, quality });
  };
  if (s.mode === 'quality') {
    const quality = isLossy(format) ? s.quality : 100;
    return { r: await encode(quality, 1), format, quality, scale: 1, fits: true };
  }
  const t = await fitToTarget(encode, s.target, {
    lossy: isLossy(format),
    longSide: longSide ?? 100_000,
    cancelled,
    progress,
  });
  return { r: t.result, format, quality: t.quality, scale: t.scale, fits: t.fits };
}

function line(parts: (string | [string, string])[]): HTMLElement {
  const p = document.createElement('div');
  for (const part of parts) {
    if (typeof part === 'string') p.append(part);
    else {
      const el = document.createElement(part[0] === 'b' ? 'b' : 'span');
      if (part[0] !== 'b') el.className = part[0];
      el.textContent = part[1];
      p.append(el);
    }
  }
  return p;
}

function renderStatus(text: string): void {
  const box = byId('ctResult');
  const small = document.createElement('small');
  small.textContent = text;
  box.replaceChildren(small);
}

function renderResult(cur: CurrentImage, out: Produced, originalSize: number): void {
  const { r } = out;
  const change = sizeChange(originalSize, r.size);
  const quality = isLossy(out.format) ? ` · quality ${out.quality}` : '';
  const rows: HTMLElement[] = [
    line([['b', 'Original '], `${formatSize(originalSize)} · ${cur.width} × ${cur.height}`]),
    line([
      ['b', 'Copy '],
      `${formatSize(r.size)} · ${r.width} × ${r.height} · ${LABEL[out.format]}${quality} `,
      [r.size <= originalSize ? 'down' : 'up', change],
    ]),
  ];
  const note = document.createElement('small');
  if (settings.mode === 'target' && !out.fits)
    note.append(
      line([
        ['warn', `Could not get under ${formatSize(settings.target)}.`],
        ' This is the smallest it can be.',
      ]),
    );
  else if (settings.mode === 'target' && out.scale < 1)
    note.textContent = 'Made smaller in pixels to fit the limit.';
  else if (r.size > originalSize)
    note.textContent = 'The copy is larger than the original. Try a lower quality or another format.';
  rows.push(note);
  byId('ctResult').replaceChildren(...rows);
}

function showCompare(out: Produced): void {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(
    new Blob([out.r.bytes as Uint8Array<ArrayBuffer>], { type: `image/${out.format}` }),
  );
  setCompare(resultUrl);
}

function clearResult(): void {
  result = null;
  setCompare(null);
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = null;
}

function scheduleRefresh(): void {
  gen++;
  clearTimeout(timer);
  timer = setTimeout(() => void refresh(), DEBOUNCE_MS);
}

async function refresh(): Promise<void> {
  if (!panelShown() || saving) return;
  const g = ++gen;
  const cur = currentImage();
  updateActions(cur);
  if (!cur) {
    clearResult();
    renderStatus('Nothing to compress: this file could not be shown.');
    return;
  }
  const sig = signature(cur);
  if (result?.sig === sig) return;
  renderStatus(settings.mode === 'target' ? 'Finding the best quality under the limit…' : 'Compressing…');
  try {
    const job = await jobFor(cur);
    const originalSize = job.bytes?.length ?? (await cur.read()).length;
    const out = await produce(
      job,
      settings,
      () => g !== gen,
      keptLongSide(cur),
      (step) => {
        if (g === gen) renderStatus(`Finding the best quality under the limit… (try ${step})`);
      },
    );
    if (g !== gen) return;
    result = { sig, out, originalSize };
    showCompare(out);
    renderResult(cur, out, originalSize);
  } catch (err) {
    if (g !== gen || err instanceof Cancelled || err instanceof EncodeCancelled) return;
    console.error('Could not compress the image', err);
    clearResult();
    renderStatus(`Could not compress this picture: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function updateActions(cur: CurrentImage | null): void {
  const n = imageList().length;
  const all = byId<HTMLButtonElement>('ctAll');
  all.hidden = n < 2;
  all.textContent = `Save all ${n} images`;
  byId<HTMLButtonElement>('ctSave').disabled = !cur || saving;
  all.disabled = saving;
  const cleanable = !!cur && ['image/jpeg', 'image/png', 'image/webp'].includes(cur.kind.mime);
  byId('ctStrip').hidden = !cleanable;
  byId<HTMLButtonElement>('ctStrip').disabled = saving;
}

function setProgress(text: string | null): void {
  byId('ctProg').hidden = text === null;
  byId('ctProgT').textContent = text ?? '';
}

async function runSaving(work: () => Promise<void>): Promise<void> {
  if (saving) return;
  saving = true;
  stopRequested = false;
  updateActions(currentImage());
  try {
    await work();
  } finally {
    saving = false;
    setProgress(null);
    updateActions(currentImage());
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function saveCurrent(): Promise<void> {
  const cur = currentImage();
  if (!cur) return;
  await runSaving(async () => {
    let out = result?.sig === signature(cur) ? result.out : null;
    try {
      if (!out) {
        setProgress('Compressing…');
        gen++;
        out = await produce(await jobFor(cur), settings, () => stopRequested, keptLongSide(cur));
      }
      setProgress(null);
      const saved = await platform().saveCopy(out.r.bytes, outputName(cur.source.name, out.format));
      if (saved) toast(`Saved ${saved} (${formatSize(out.r.size)})`);
    } catch (err) {
      if (err instanceof Cancelled || err instanceof EncodeCancelled) return toast('Stopped');
      console.error('Could not save the compressed copy', err);
      toast(`Could not save: ${errorText(err)}`);
    }
  });
  void refresh();
}

/** Every image of the set with the same settings; turning and cropping apply to the shown image only. */
async function saveAll(): Promise<void> {
  const list = imageList();
  if (list.length < 2) return;
  let sink;
  try {
    sink = await sinkFor(list.length);
  } catch (err) {
    console.error('Could not choose where to save', err);
    toast(`Could not save: ${errorText(err)}`);
    return;
  }
  if (!sink) return;
  const target = sink;
  const batch = Date.now();
  await runSaving(async () => {
    gen++;
    let saved = 0;
    const skipped: string[] = [];
    for (let i = 0; i < list.length && !stopRequested; i++) {
      const src = list[i]!;
      setProgress(`Saving ${i + 1} of ${list.length}…`);
      try {
        const bytes = await src.read();
        const kind = sniffImage(bytes);
        if (!kind?.shows) {
          skipped.push(src.name);
          continue;
        }
        const cur = currentImage();
        const here = cur?.index === i ? cur : null;
        const svg = kind.mime === 'image/svg+xml';
        const job: Job = {
          sourceKey: `batch:${batch}:${i}`,
          mime: kind.mime,
          bytes: svg ? undefined : bytes,
          pixels: svg ? await svgPixelsFromBytes(bytes) : undefined,
          turns: here?.turns ?? 0,
          flipX: here?.flipX ?? false,
          flipY: here?.flipY ?? false,
          crop: here?.crop ?? undefined,
        };
        const out = await produce(job, settings, () => stopRequested);
        await target.write(out.r.bytes, outputName(src.name, out.format));
        saved++;
      } catch (err) {
        if (err instanceof Cancelled || err instanceof EncodeCancelled) break;
        console.error(`Could not compress ${src.name}`, err);
        skipped.push(src.name);
      }
    }
    forgetDecoded();
    const stopped = stopRequested ? ' (stopped)' : '';
    toast(
      skipped.length
        ? `Saved ${saved} of ${list.length} images${stopped}. Not saved: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`
        : `Saved ${saved} of ${list.length} images${stopped}`,
    );
  });
  void refresh();
}

async function stripOnly(): Promise<void> {
  const cur = currentImage();
  if (!cur) return;
  await runSaving(async () => {
    try {
      const res = stripMetadata(await cur.read());
      if (!res) return toast('Only JPEG, PNG and WebP can be cleaned without saving the picture again');
      if (!res.removed.length) return toast('This picture has no camera details or location to remove');
      const format = resolveFormat('same', cur.kind.mime);
      const saved = await platform().saveCopy(res.bytes, outputName(cur.source.name, format, 'clean'));
      if (saved) toast(`Saved ${saved} without ${res.removed.join(', ')}`);
    } catch (err) {
      console.error('Could not remove the hidden details', err);
      toast(`Could not save: ${errorText(err)}`);
    }
  });
}

function syncForm(): void {
  const s = settings;
  byId<HTMLSelectElement>('ctFormat').value = s.format;
  const targetMode = s.mode === 'target';
  byId('ctModeQ').classList.toggle('on', !targetMode);
  byId('ctModeT').classList.toggle('on', targetMode);
  byId('ctModeQ').setAttribute('aria-pressed', String(!targetMode));
  byId('ctModeT').setAttribute('aria-pressed', String(targetMode));
  byId('ctQBox').hidden = targetMode;
  byId('ctTBox').hidden = !targetMode;
  const cur = currentImage();
  const lossless =
    s.format === 'png' || (s.format === 'same' && !!cur && resolveFormat('same', cur.kind.mime) === 'png');
  byId('ctQ').closest('.ctslide')!.toggleAttribute('hidden', lossless);
  byId('ctQBox').querySelector('.ctends')!.toggleAttribute('hidden', lossless);
  byId('ctLossless').hidden = !lossless;
  byId<HTMLInputElement>('ctQ').value = String(s.quality);
  byId('ctQV').textContent = String(s.quality);
  const mb = s.target >= 1024 * 1024 && s.target % (1024 * 1024) === 0;
  const tInput = byId<HTMLInputElement>('ctT');
  if (document.activeElement !== tInput) {
    tInput.value = String(mb ? s.target / (1024 * 1024) : Math.round((s.target / 1024) * 10) / 10);
    byId<HTMLSelectElement>('ctTU').value = mb ? 'MB' : 'KB';
  }
  byId('ctChips')
    .querySelectorAll<HTMLElement>('button')
    .forEach((b) => b.classList.toggle('on', Number(b.dataset.kb) * 1024 === s.target));
  byId<HTMLSelectElement>('ctResize').value = s.resize;
  byId('ctResizeBox').hidden = s.resize === 'none';
  const rInput = byId<HTMLInputElement>('ctResizeV');
  if (document.activeElement !== rInput) rInput.value = String(s.resize === 'percent' ? s.percent : s.long);
  byId('ctResizeU').textContent = s.resize === 'percent' ? '%' : 'px';
}

function change(next: Partial<ToolSettings>): void {
  settings = parseSettings({ ...settings, ...next });
  saveSettings();
  syncForm();
  scheduleRefresh();
}

function readTarget(): void {
  const input = byId<HTMLInputElement>('ctT');
  const bytes = parseTarget(input.value, byId<HTMLSelectElement>('ctTU').value === 'MB' ? 'MB' : 'KB');
  input.setAttribute('aria-invalid', String(bytes === null));
  if (bytes !== null) change({ target: bytes });
}

function readResize(): void {
  const input = byId<HTMLInputElement>('ctResizeV');
  const v = Number(input.value.trim());
  const ok =
    Number.isInteger(v) && (settings.resize === 'percent' ? v >= 1 && v <= 100 : v >= 16 && v <= MAX_SIDE);
  input.setAttribute('aria-invalid', String(!ok));
  if (ok) change(settings.resize === 'percent' ? { percent: v } : { long: v });
}

/** Tools panel tiles: with images on screen they open the panel; otherwise they ask for images first. */
async function startTool(focus: 'compress' | 'convert'): Promise<void> {
  // While a photo is marked up, these tools work on the photos it came from (the marks stay open).
  if (!imageShown(hasDocument()) && !backToImages()) {
    let files;
    try {
      files = await platform().openImages();
    } catch (err) {
      console.error('The image picker failed', err);
      toast('Could not open these images');
      return;
    }
    if (!files.length) return;
    openImages(files.map(pickedFrom));
  }
  setSide('edit');
  if (focus === 'convert') byId('ctFormat').focus();
  else byId(settings.mode === 'target' ? 'ctT' : 'ctQ').focus();
}

function syncCrop(): void {
  const c = cropState();
  byId('ctCropInfo').textContent = c.size ? `${c.size[0]} × ${c.size[1]}` : 'Whole picture';
  byId('ctCropX').hidden = !c.size || c.editing;
  byId('ctCropB').hidden = c.editing;
  byId('ctCropB').textContent = c.size ? 'Change' : 'Crop';
  byId('ctCropBar').hidden = !c.editing;
  byId('ctAspects')
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => {
      const on = b.dataset.a === c.aspect;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  byId('ivCropB').classList.toggle('on', c.editing);
  byId('ivCropB').setAttribute('aria-pressed', String(c.editing));
}

function initCropControls(): void {
  byId('ctCropB').onclick = () => startCrop();
  byId('ctCropX').onclick = () => clearCrop();
  byId('ctCropReset').onclick = () => resetCropBox();
  byId('ctCropCancel').onclick = () => endCrop(false);
  byId('ctCropApply').onclick = () => endCrop(true);
  byId('ctAspects')
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => (b.onclick = () => setCropAspect(b.dataset.a as Aspect)));
}

export function initImageTools(): void {
  syncForm();
  initCropControls();
  syncCrop();
  byId('ctFormat').onchange = () =>
    change({ format: byId<HTMLSelectElement>('ctFormat').value as ToolSettings['format'] });
  byId('ctModeQ').onclick = () => change({ mode: 'quality' });
  byId('ctModeT').onclick = () => change({ mode: 'target' });
  byId('ctQ').oninput = () => change({ quality: Number(byId<HTMLInputElement>('ctQ').value) });
  byId('ctT').oninput = readTarget;
  byId('ctTU').onchange = readTarget;
  byId('ctChips')
    .querySelectorAll<HTMLElement>('button')
    .forEach((b) => (b.onclick = () => change({ target: Number(b.dataset.kb) * 1024 })));
  byId('ctResize').onchange = () =>
    change({ resize: byId<HTMLSelectElement>('ctResize').value as ToolSettings['resize'] });
  byId('ctResizeV').oninput = readResize;
  byId('ctSave').onclick = () => void saveCurrent();
  byId('ctAll').onclick = () => void saveAll();
  byId('ctStrip').onclick = () => void stripOnly();
  byId('ctCancel').onclick = () => {
    stopRequested = true;
    // A long AVIF encode cannot be interrupted any other way.
    stopEncoding();
  };
  byId('tCompressImg').onclick = () => void startTool('compress');
  byId('tConvertImg').onclick = () => void startTool('convert');
  onViewerChange((c) => {
    if (c === 'crop') {
      syncCrop();
      return;
    }
    if (c === 'closed') {
      gen++;
      clearResult();
      forgetDecoded();
      return;
    }
    if (c === 'image') syncForm();
    if (panelShown()) {
      if (c === 'side' && result) return;
      scheduleRefresh();
    } else {
      gen++;
      if (c === 'side') clearResult();
    }
  });
}
