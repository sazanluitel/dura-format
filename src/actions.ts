import { History, type Snapshot } from './history';
import { S } from './state';
import { drawItems } from './items/items';
import { paintAll } from './annotate/ink';
import { renderDocument } from './viewer/viewer';
import { ui } from './ui/toolbar';
import { documentChanged } from './events';

export const history = new History(150);

/** Records the current items, drawings and page layout as one undo step. */
export function commit(): void {
  history.push({ i: S.items, s: S.strokes, po: S.pord, pr: S.prot });
  ui();
  documentChanged('edit');
}

let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
/** Groups rapid keyboard nudges into one undo step. */
export function commitSoon(): void {
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(commit, 400);
}

function restore(o: Snapshot): void {
  S.items = o.i;
  S.strokes = o.s;
  S.sel = null;
  const pagesChanged = JSON.stringify([o.po, o.pr]) !== JSON.stringify([S.pord, S.prot]);
  S.pord = o.po;
  S.prot = o.pr;
  if (pagesChanged) void renderDocument().then(ui);
  else {
    drawItems();
    paintAll();
  }
  documentChanged('edit');
}

export function undo(): void {
  const o = history.undo();
  if (o) restore(o);
}

export function redo(): void {
  const o = history.redo();
  if (o) restore(o);
}
