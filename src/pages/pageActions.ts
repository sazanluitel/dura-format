import { S, selectedItem } from '../state';
import { rotateBoxWithPage, rotatePointCW } from '../geometry';
import { commit } from '../actions';
import { toast } from '../ui/dom';
import { ui } from '../ui/toolbar';
import { drawItems, itemSize } from '../items/items';
import { paintPage } from '../annotate/ink';
import { pageEl, removePage, rerenderPage, updatePageUi } from '../viewer/viewer';
import { openSaveSelected } from '../organize/saveSelected';
import { printPages } from '../export/printPdf';

export type PageAction = 'del' | 'up' | 'down' | 'rot' | 'save' | 'print';

/** Removes pages from the document in one undo step. At least one page always stays. */
export function deletePages(keys: readonly number[]): boolean {
  const drop = new Set(keys.filter((p) => S.pord.includes(p)));
  if (!drop.size) return false;
  if (drop.size >= S.pord.length) {
    toast('A document needs at least one page');
    return false;
  }
  S.pord = S.pord.filter((p) => !drop.has(p));
  for (const p of drop) removePage(p);
  const it = selectedItem();
  if (it && drop.has(it.p)) S.sel = null;
  updatePageUi();
  ui();
  commit();
  toast(
    drop.size === 1
      ? 'Page deleted. Use Undo to bring it back.'
      : `${drop.size} pages deleted. Use Undo to bring them back.`,
  );
  return true;
}

export function deletePage(p: number): void {
  if (S.pord.length > 1) deletePages([p]);
}

export function movePage(p: number, dir: -1 | 1): void {
  const i = S.pord.indexOf(p);
  const j = i + dir;
  const el = pageEl(p);
  if (i < 0 || !el || j < 0 || j >= S.pord.length) return;
  [S.pord[i], S.pord[j]] = [S.pord[j]!, S.pord[i]!];
  const parent = el.parentNode!;
  if (dir < 0) parent.insertBefore(el, el.previousElementSibling);
  else parent.insertBefore(el.nextElementSibling!, el);
  updatePageUi();
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  commit();
}

/** Turns page p a quarter clockwise; everything placed or drawn on it turns with the paper. No commit. */
function turnPage(p: number): boolean {
  const pg = S.pages[p];
  if (!pg || S.pord.indexOf(p) < 0) return false;
  const H = pg.h;
  for (const it of S.items) {
    if (it.p !== p) continue;
    const { w, h } = itemSize(it);
    const b = rotateBoxWithPage({ x: it.x, y: it.y, w, h, r: it.r || 0 }, H);
    it.x = b.x;
    it.y = b.y;
    it.r = b.r;
  }
  for (const st of S.strokes) if (st.p === p) st.pts = st.pts.map(([x, y]) => rotatePointCW(x, y, H));
  S.prot[p] = ((S.prot[p] ?? 0) + 90) % 360;
  return true;
}

/** Turns pages clockwise in one undo step. */
export async function rotatePages(keys: readonly number[]): Promise<void> {
  const turned = [...new Set(keys)].filter(turnPage);
  if (!turned.length) return;
  for (const p of turned) await rerenderPage(p);
  drawItems();
  for (const p of turned) paintPage(p);
  updatePageUi();
  commit();
}

export function rotatePage(p: number): Promise<void> {
  return rotatePages([p]);
}

export async function pageAction(a: PageAction, p: number): Promise<void> {
  if (a === 'del') deletePage(p);
  else if (a === 'up') movePage(p, -1);
  else if (a === 'down') movePage(p, 1);
  else if (a === 'rot') await rotatePage(p);
  else if (a === 'save') openSaveSelected([p], 'Save page as new file');
  else await printPages([p]);
}
