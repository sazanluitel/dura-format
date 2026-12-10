import { hasDocument } from '../document/sources';
import { GRID_MAX_SCALE, GRID_MIN_SCALE, MAX_SCALE, MIN_SCALE, S } from '../state';
import { byId } from './dom';
import { pageAtY, viewTop, zoomTo } from '../viewer/viewer';
import { formatZoom, parseZoomInput, wheelFactor } from '../viewer/zoomMath';
import { viewMode } from '../organize/view';
import { gridZoom, selectedPages, setGridZoom } from '../organize/grid';

/** The page under the upper third of the view in the editor, or null when nothing is open. */
export function currentPage(): number | null {
  if (!hasDocument() || !S.pord.length) return null;
  const main = byId('main');
  const top = viewTop();
  const bottom = Math.min(main.getBoundingClientRect().bottom, window.innerHeight);
  const el = pageAtY(top + (bottom - top) / 3);
  return el ? Number(el.dataset.i) : (S.pord[0] ?? null);
}

/** "Page N of M" in the editor; "M pages · K selected" in the Multi page view. */
export function updatePageInfo(): void {
  const info = byId('pgInfo');
  const n = S.pord.length;
  if (!hasDocument() || !n) {
    info.textContent = '';
    return;
  }
  if (viewMode() === 'grid') {
    const k = selectedPages().length;
    info.textContent = `${n} page${n === 1 ? '' : 's'}${k ? ` · ${k} selected` : ''}`;
    return;
  }
  const p = currentPage();
  const i = p == null ? 0 : S.pord.indexOf(p);
  info.textContent = `Page ${Math.max(0, i) + 1} of ${n}`;
}

/** The zoom the bottom bar controls: page zoom in the editor, preview size in the Multi page view. */
interface ZoomControl {
  get(): number;
  min: number;
  max: number;
  set(scale: number, at?: { x: number; y: number }, continuous?: boolean): void;
}

const pageZoom: ZoomControl = {
  get: () => S.scale,
  min: MIN_SCALE,
  max: MAX_SCALE,
  set: (scale, at, continuous) => zoomTo(scale, at, continuous),
};

const previewZoom: ZoomControl = {
  get: gridZoom,
  min: GRID_MIN_SCALE,
  max: GRID_MAX_SCALE,
  set: (scale, _at, continuous) => {
    setGridZoom(Math.round(scale * 100) / 100, continuous);
    updateZoomField();
  },
};

const zoomControl = (): ZoomControl => (viewMode() === 'grid' ? previewZoom : pageZoom);

export function updateZoomField(): void {
  const field = byId<HTMLInputElement>('zVal');
  if (document.activeElement !== field) field.value = formatZoom(zoomControl().get());
}

function initZoomField(): void {
  const field = byId<HTMLInputElement>('zVal');
  const revert = () => (field.value = formatZoom(zoomControl().get()));
  const apply = () => {
    const z = zoomControl();
    const v = parseZoomInput(field.value, z.min, z.max);
    if (v == null) revert();
    else {
      z.set(v);
      field.value = formatZoom(z.get());
    }
  };
  field.addEventListener('focus', () => field.select());
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      apply();
      field.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      revert();
      field.blur();
    }
  });
  field.addEventListener('blur', apply);
}

const step = (factor: number) => {
  const z = zoomControl();
  z.set(Math.min(z.max, Math.max(z.min, z.get() * factor)));
};

/** Ctrl+wheel (and touchpad pinch, which browsers report as Ctrl+wheel) zooms around the pointer. */
function initWheelZoom(): void {
  const main = byId('main');
  // Accumulated in full precision so small pinch steps are not lost to rounding at 1%.
  let target = S.scale;
  let lastWheel = 0;
  let lastControl: ZoomControl | null = null;
  main.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      // Over the document this replaces the browser's own page zoom.
      e.preventDefault();
      if (!hasDocument()) return;
      const z = zoomControl();
      const now = performance.now();
      if (now - lastWheel > 300 || z !== lastControl) target = z.get();
      lastWheel = now;
      lastControl = z;
      target *= wheelFactor(e.deltaY, e.deltaMode);
      target = Math.min(z.max, Math.max(z.min, target));
      z.set(target, { x: e.clientX, y: e.clientY }, true);
    },
    { passive: false },
  );
}

export function initStatusBar(): void {
  byId('zIn').onclick = () => step(1.15);
  byId('zOut').onclick = () => step(1 / 1.15);
  initZoomField();
  initWheelZoom();
  let raf = 0;
  byId('main').addEventListener(
    'scroll',
    () => {
      if (raf || viewMode() === 'grid') return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        updatePageInfo();
      });
    },
    { passive: true },
  );
}
