import { byId } from './dom';

export type PanelId = 'tools' | 'sign' | 'settings';

const PANELS: readonly PanelId[] = ['tools', 'sign', 'settings'];

// Everything starts hidden: the document gets the whole window until a panel or the tools are asked for.
let panel: PanelId | null = null;
let annotate = false;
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

/** `layoutChanged` runs whenever a panel opens or closes, because the pages get a different width. */
export function initShell(layoutChanged: () => void): void {
  onLayoutChange = layoutChanged;
  for (const id of PANELS) {
    const b = document.querySelector<HTMLElement>(`.rb[data-panel="${id}"]`);
    if (b) b.onclick = () => togglePanel(id);
  }
  document.querySelectorAll<HTMLElement>('#panel [data-close]').forEach((b) => (b.onclick = closePanel));
  syncPanels();
}
