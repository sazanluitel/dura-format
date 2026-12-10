import { hasDocument } from '../document/sources';
import { MAX_SCALE, MIN_SCALE, S } from '../state';
import { byId } from './dom';
import { pageAtY, viewTop, zoom, zoomTo } from '../viewer/viewer';
import { formatZoom, parseZoomInput, wheelFactor } from '../viewer/zoomMath';

/** "Page N of M" for the page under the upper third of the view. */
export function updatePageInfo(): void {
  const info = byId('pgInfo');
  const n = S.pord.length;
  if (!hasDocument() || !n) {
    info.textContent = '';
    return;
  }
  const main = byId('main');
  const top = viewTop();
  const bottom = Math.min(main.getBoundingClientRect().bottom, window.innerHeight);
  const el = pageAtY(top + (bottom - top) / 3);
  const i = el ? S.pord.indexOf(Number(el.dataset.i)) : 0;
  info.textContent = `Page ${Math.max(0, i) + 1} of ${n}`;
}

export function updateZoomField(): void {
  const field = byId<HTMLInputElement>('zVal');
  if (document.activeElement !== field) field.value = formatZoom(S.scale);
}

function initZoomField(): void {
  const field = byId<HTMLInputElement>('zVal');
  const revert = () => (field.value = formatZoom(S.scale));
  const apply = () => {
    const v = parseZoomInput(field.value);
    if (v == null) revert();
    else {
      zoomTo(v);
      field.value = formatZoom(S.scale);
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

/** Ctrl+wheel (and touchpad pinch, which browsers report as Ctrl+wheel) zooms around the pointer. */
function initWheelZoom(): void {
  const main = byId('main');
  // Accumulated in full precision so small pinch steps are not lost to rounding at 1%.
  let target = S.scale;
  let lastWheel = 0;
  main.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      // Over the document this replaces the browser's own page zoom.
      e.preventDefault();
      if (!hasDocument()) return;
      const now = performance.now();
      if (now - lastWheel > 300) target = S.scale;
      lastWheel = now;
      target *= wheelFactor(e.deltaY, e.deltaMode);
      target = Math.min(MAX_SCALE, Math.max(MIN_SCALE, target));
      zoomTo(target, { x: e.clientX, y: e.clientY }, true);
    },
    { passive: false },
  );
}

export function initStatusBar(): void {
  byId('zIn').onclick = () => zoom(1.15);
  byId('zOut').onclick = () => zoom(1 / 1.15);
  initZoomField();
  initWheelZoom();
  let raf = 0;
  byId('main').addEventListener(
    'scroll',
    () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        updatePageInfo();
      });
    },
    { passive: true },
  );
}
