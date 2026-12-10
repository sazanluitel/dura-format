import { S } from '../state';
import { byId } from '../ui/dom';
import { ui } from '../ui/toolbar';
import { assetSize } from '../items/items';
import { renderLib } from './library';

/** Translucent preview of the active image that follows the mouse while it is over a page. */
const ghost: HTMLDivElement = (() => {
  const g = document.createElement('div');
  g.className = 'ghost';
  g.innerHTML = '<img alt="">';
  return g;
})();

let lastMove: { x: number; y: number; page: HTMLElement } | null = null;

export function hideGhost(): void {
  ghost.style.display = 'none';
}

export function forgetPointer(): void {
  lastMove = null;
  hideGhost();
}

/** Repositions the preview; called with no arguments to refresh it after a size change. */
export function moveGhost(e?: PointerEvent, page?: HTMLElement): void {
  if (e && page) lastMove = { x: e.clientX, y: e.clientY, page };
  const a = S.place ? S.a[S.place] : undefined;
  if (!S.place || !lastMove || !lastMove.page.isConnected || !a?.out) {
    hideGhost();
    return;
  }
  const pg = lastMove.page;
  const r = pg.getBoundingClientRect();
  const { w, h } = assetSize(S.place);
  if (ghost.parentNode !== pg) pg.appendChild(ghost);
  Object.assign(ghost.style, {
    display: 'block',
    width: `${w * S.scale}px`,
    height: `${h * S.scale}px`,
    left: `${lastMove.x - r.left - (w * S.scale) / 2}px`,
    top: `${lastMove.y - r.top - (h * S.scale) / 2}px`,
  });
}

/**
 * Makes a library image active (carried on the cursor), or releases it with null. With `keep` it stays
 * active after each placement; otherwise the next click on a page places it once and releases it.
 */
export function setPlace(id: string | null, keep = false): void {
  const a = id ? S.a[id] : undefined;
  S.place = id && a?.out ? id : null;
  S.placeKeep = !!S.place && keep;
  if (S.place) S.lastUsed = S.place;
  const pages = byId('pages');
  if (S.place && a?.out) {
    if (S.tool !== 'select') {
      S.tool = 'select';
      pages.classList.remove('draw', 'text');
    }
    ghost.querySelector('img')!.src = a.out;
  }
  pages.classList.toggle('placing', !!S.place);
  hideGhost(); // shown again when the mouse moves over a page
  renderLib();
  ui();
}
