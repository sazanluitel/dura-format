import { byId } from './dom';

export type PanelId = 'pages' | 'tools' | 'sign' | 'settings';

const PANELS: readonly PanelId[] = ['pages', 'tools', 'sign', 'settings'];

// Everything starts hidden: the document gets the whole window until a panel or the tools are asked for.
let panel: PanelId | null = null;
let annotate = false;
// Home is always shown when nothing is open; with a document open, only when asked for.
let homeWanted = false;
// While the first document loads, its page placeholders are shown instead of Home.
let opening = false;
let docScroll: { top: number; left: number } | null = null;
let onLayoutChange: () => void = () => {};

export const openPanelId = (): PanelId | null => panel;
export const isAnnotateOpen = (): boolean => annotate;

/** Pure toggle rule, so the rail buttons behave like tabs that can also be closed. */
export function nextPanel(current: PanelId | null, clicked: PanelId): PanelId | null {
  return current === clicked ? null : clicked;
}

function syncPanels(): void {
  byId('panel').hidden = panel === null;
  for (const id of PANELS) {
    byId(`pnl-${id}`).hidden = id !== panel;
    const b = document.querySelector<HTMLElement>(`.rb[data-panel="${id}"]`);
    if (b) {
      b.classList.toggle('on', id === panel);
      b.setAttribute('aria-pressed', String(id === panel));
    }
  }
  // The pages get narrower or wider, so the page tools may need to tuck in or out.
  onLayoutChange();
  for (const fn of panelListeners) fn(panel);
}

const panelListeners = new Set<(panel: PanelId | null) => void>();

/** Runs after a panel opened or closed (null: none is open). */
export function onPanelChange(fn: (panel: PanelId | null) => void): void {
  panelListeners.add(fn);
}

export function openPanel(id: PanelId): void {
  if (panel === id) return;
  panel = id;
  syncPanels();
}

export function closePanel(): void {
  if (panel === null) return;
  panel = null;
  syncPanels();
}

export function togglePanel(id: PanelId): void {
  panel = nextPanel(panel, id);
  syncPanels();
}

export const homeShown = (hasDocument: boolean): boolean => !opening && (homeWanted || !hasDocument);

export function setHomeWanted(on: boolean): void {
  homeWanted = on;
}

export function setOpening(on: boolean): void {
  opening = on;
}

/** Shows Home or the document; called from the toolbar's ui() after every state change. */
export function syncHome(hasDocument: boolean, docName: string): void {
  const show = homeShown(hasDocument);
  const main = byId('main');
  const was = main.classList.contains('home');
  // Home and the pages share one scroll area, so keep the reading position across a visit to Home.
  if (show && !was) docScroll = { top: main.scrollTop, left: main.scrollLeft };
  main.classList.toggle('home', show);
  if (show && !was) main.scrollTop = 0;
  if (!show && was && hasDocument && docScroll) {
    main.scrollTop = docScroll.top;
    main.scrollLeft = docScroll.left;
  }
  // Page info and page tools were measured while the pages were hidden; measure them again.
  if (show !== was) onLayoutChange();
  if (!hasDocument) docScroll = null;
  byId('home').hidden = !show;
  const back = byId('homeBack');
  back.hidden = !(show && hasDocument);
  byId('homeBackName').textContent = docName;
  const b = byId<HTMLButtonElement>('rHome');
  b.classList.toggle('on', show);
  b.setAttribute('aria-pressed', String(show));
}

export function setAnnotateOpen(on: boolean): void {
  annotate = on;
}

/** Shows or hides the annotation tools; called from the toolbar's ui() after every state change. */
export function syncAnnotate(visible: boolean, canAnnotate: boolean): void {
  byId('annot').hidden = !visible;
  const b = byId<HTMLButtonElement>('rAnnot');
  b.disabled = !canAnnotate;
  b.classList.toggle('on', visible && canAnnotate);
  b.setAttribute('aria-pressed', String(visible && canAnnotate));
}

/** `layoutChanged` runs when a panel opens or closes, or Home is left or shown: the pages are resized or reappear. */
export function initShell(layoutChanged: () => void): void {
  onLayoutChange = layoutChanged;
  for (const id of PANELS) {
    const b = document.querySelector<HTMLElement>(`.rb[data-panel="${id}"]`);
    if (b) b.onclick = () => togglePanel(id);
  }
  document.querySelectorAll<HTMLElement>('#panel [data-close]').forEach((b) => (b.onclick = closePanel));
  syncPanels();
}
