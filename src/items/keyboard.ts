import { hasDocument } from '../document/sources';
import { S, selectedItem, type Tool } from '../state';
import { commitSoon, redo, undo } from '../actions';
import { deleteItem, drawItems, setRotation } from './items';
import { startEdit } from '../annotate/text';
import { setTool } from '../ui/toolbar';
import { handleGridKey, viewMode } from '../organize/view';
import { handleViewerKey } from '../viewer/navigation';
import { openFind } from '../viewer/find';

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  t: 'text',
  p: 'pen',
  h: 'hl',
  l: 'line',
  a: 'arrow',
  r: 'rect',
  e: 'eraser',
};

const NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function onKeyDown(e: KeyboardEvent): void {
  const target = e.target as HTMLElement;
  // Viewer shortcuts (find, fit, go to page) work from anywhere except while typing text on a page.
  if (!target.isContentEditable && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
    if (hasDocument() && viewMode() !== 'grid') {
      e.preventDefault();
      openFind();
    }
    return;
  }
  if (!target.isContentEditable && handleViewerKey(e)) return;
  if (target.matches('input,select,textarea')) return;
  if (target.isContentEditable) {
    if (e.key === 'Escape') target.blur();
    return;
  }
  const k = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && k === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (viewMode() === 'grid') {
    handleGridKey(e);
    return;
  }
  if (mod) return;
  if (e.key === 'Escape') {
    setTool('select');
    S.sel = null;
    drawItems();
    return;
  }
  const it = selectedItem();
  if (it) {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteItem(it.id);
      return;
    }
    if (e.key === 'Enter' && it.kind === 'text') {
      e.preventDefault();
      startEdit(it);
      return;
    }
    const n = NUDGE[e.key];
    if (n) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      it.x += n[0] * step;
      it.y += n[1] * step;
      drawItems();
      commitSoon();
      return;
    }
    if ('[]{}'.includes(e.key) && e.key.length === 1) {
      e.preventDefault();
      const step = e.shiftKey ? 15 : 1;
      setRotation(it, (it.r || 0) + (e.key === ']' || e.key === '}' ? step : -step));
      commitSoon();
      return;
    }
  }
  const tool = TOOL_KEYS[k];
  if (tool && hasDocument()) setTool(tool);
}

export function initKeyboard(): void {
  document.addEventListener('keydown', onKeyDown);
}
