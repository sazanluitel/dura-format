import { S } from '../state';
import { byId } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { renderComposite, type CompositeJob } from '../render/composite';
import { viewMode } from '../organize/view';
import { currentPage } from '../ui/statusbar';
import { scrollToPage } from './navigation';

const IDLE_MS = 2000;
const WHEEL_GAP_MS = 350;

let on = false;
let index = 0;
let job: CompositeJob | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let lastWheel = 0;

export const isPresenting = (): boolean => on;

function wake(): void {
  const el = byId('present');
  el.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => el.classList.add('idle'), IDLE_MS);
}

/** Draws the page at `index`, as large as the screen allows, with everything placed or drawn on it. */
function show(): void {
  const p = S.pord[index];
  const size = p == null ? undefined : S.pages[p];
  if (p == null || !size) return;
  job?.cancel();
  const scale = Math.min(innerWidth / size.w, innerHeight / size.h);
  let mine: CompositeJob;
  try {
    mine = renderComposite(p, scale);
  } catch (err) {
    console.error('Could not show the page', err);
    return;
  }
  job = mine;
  mine.canvas.style.width = `${Math.floor(size.w * scale)}px`;
  mine.canvas.style.height = `${Math.floor(size.h * scale)}px`;
  byId('presentInfo').textContent = `${index + 1} / ${S.pord.length}`;
  wake();
  mine.promise
    .then((done) => {
      if (!done || job !== mine) {
        mine.canvas.width = mine.canvas.height = 0;
        return;
      }
      const stage = byId('presentStage');
      for (const old of stage.querySelectorAll('canvas')) old.width = old.height = 0;
      stage.replaceChildren(mine.canvas);
    })
    .catch((err: unknown) => console.error('Could not show the page', err));
}

function step(by: number): void {
  const next = Math.min(S.pord.length - 1, Math.max(0, index + by));
  if (next === index) return;
  index = next;
  show();
}

function onKey(e: KeyboardEvent): void {
  if (!on) return;
  // Nothing else in the app reacts to keys while presenting.
  e.stopPropagation();
  const k = e.key;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'].includes(k)) step(1);
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(k)) step(-1);
  else if (k === 'Home') step(-index);
  else if (k === 'End') step(S.pord.length);
  else if (k === 'Escape') void stopPresenting();
  // F5 again must not reload the page (and close the document).
  else if (k !== 'F5') return;
  e.preventDefault();
}

export async function startPresenting(): Promise<void> {
  if (on || !hasDocument() || viewMode() === 'grid') return;
  on = true;
  const p = currentPage();
  index = Math.max(0, p == null ? 0 : S.pord.indexOf(p));
  const el = byId('present');
  el.hidden = false;
  el.focus();
  try {
    await el.requestFullscreen();
  } catch (err) {
    // Without full screen (refused, or not supported) the black overlay still covers the window.
    console.warn('Full screen is not available; presenting in the window', err);
  }
  show();
}

export async function stopPresenting(): Promise<void> {
  if (!on) return;
  on = false;
  job?.cancel();
  job = null;
  clearTimeout(idleTimer);
  const el = byId('present');
  el.hidden = true;
  for (const c of byId('presentStage').querySelectorAll('canvas')) c.width = c.height = 0;
  byId('presentStage').replaceChildren();
  if (document.fullscreenElement)
    await document.exitFullscreen().catch((err: unknown) => console.warn('Could not leave full screen', err));
  // Continue reading where the presentation ended.
  const p = S.pord[index];
  if (p != null) scrollToPage(p);
}

export function initPresent(): void {
  const el = byId('present');
  byId('bPresent').onclick = () => void startPresenting();
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5' && !e.ctrlKey && !e.altKey && !e.metaKey && hasDocument() && viewMode() !== 'grid') {
      // Replaces the browser's reload, which would close the document.
      e.preventDefault();
      void startPresenting();
    }
  });
  // Leaving full screen with the browser's own Esc or F11 ends the presentation too.
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && on) void stopPresenting();
  });
  el.addEventListener('click', () => step(1));
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    step(-1);
  });
  el.addEventListener('pointermove', wake);
  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheel < WHEEL_GAP_MS || Math.abs(e.deltaY) < 4) return;
      lastWheel = now;
      step(e.deltaY > 0 ? 1 : -1);
    },
    { passive: false },
  );
  addEventListener('resize', () => {
    if (on) show();
  });
}
