import { S, selectedItem } from '../state';
import { rotateBoxWithPage, rotatePointCW } from '../geometry';
import { commit } from '../actions';
import { toast } from '../ui/dom';
import { ui } from '../ui/toolbar';
import { drawItems, itemSize } from '../items/items';
import { paintPage } from '../annotate/ink';
import { pageEl, removePage, rerenderPage, updatePageUi } from '../viewer/viewer';

export type PageAction = 'del' | 'up' | 'down' | 'rot';

export function deletePage(p: number): void {
  const i = S.pord.indexOf(p);
  if (i < 0 || S.pord.length <= 1) return;
  S.pord.splice(i, 1);
  removePage(p);
  if (selectedItem()?.p === p) S.sel = null;
  updatePageUi();
  ui();
  commit();
  toast('Page deleted. Use Undo to bring it back.');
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

/** Turns the page clockwise; everything placed or drawn on it turns with the paper. */
export async function rotatePage(p: number): Promise<void> {
  const pg = S.pages[p];
  if (!pg || S.pord.indexOf(p) < 0) return;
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
  await rerenderPage(p);
  drawItems();
  paintPage(p);
  updatePageUi();
  commit();
}

export async function pageAction(a: PageAction, p: number): Promise<void> {
  if (a === 'del') deletePage(p);
  else if (a === 'up') movePage(p, -1);
  else if (a === 'down') movePage(p, 1);
  else await rotatePage(p);
}
