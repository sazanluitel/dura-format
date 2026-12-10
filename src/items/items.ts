import { S, selectedItem, type ImageItem, type Item, type PageSize } from '../state';
import { clamp, mmToPt, normalizeAngle, resizeFromCorner, snapRotation } from '../geometry';
import { commit } from '../actions';
import { ICONS, byId, toast } from '../ui/dom';
import { ui } from '../ui/toolbar';
import { startEdit, styleText } from '../annotate/text';

/** Library default size of an image, in points. */
export function assetSize(t: string): { w: number; h: number } {
  const a = S.a[t];
  return { w: mmToPt(a?.w ?? 0), h: mmToPt(a?.h ?? 0) };
}

/** A copy that was resized has its own size; otherwise it follows the library size. */
export function itemSize(it: Item): { w: number; h: number } {
  if (it.w != null && it.h != null) return { w: it.w, h: it.h };
  return it.kind === 'img' ? assetSize(it.t) : { w: it.w ?? 0, h: it.h ?? 0 };
}

export function addItem(t: string, pi: number, cx: number, cy: number): void {
  const pg = S.pages[pi];
  if (!pg) return;
  const { w, h } = assetSize(t);
  const it: ImageItem = {
    id: S.uid++,
    kind: 'img',
    t,
    p: pi,
    r: 0,
    x: clamp(cx - w / 2, 0, pg.w - w),
    y: clamp(cy - h / 2, 0, pg.h - h),
  };
  S.items.push(it);
  S.sel = it.id;
  drawItems();
  commit();
}

export function drawItems(): void {
  if (S.editing) return; // rebuilding while typing would lose the caret
  document.querySelectorAll('.it').forEach((n) => n.remove());
  const pages: Record<string, HTMLElement> = {};
  document.querySelectorAll<HTMLElement>('.pg').forEach((e) => {
    if (e.dataset.i) pages[e.dataset.i] = e;
  });
  for (const it of S.items) {
    const pg = pages[it.p];
    const pd = S.pages[it.p];
    if (!pg || !pd) continue;
    const txt = it.kind === 'text';
    const a = it.kind === 'img' ? S.a[it.t] : null;
    if (!txt && !a?.out) continue;
    const d = document.createElement('div');
    d.className = 'it' + (S.sel === it.id ? ' s' : '');
    d.dataset.id = String(it.id);
    const corners = txt ? ['1,1'] : ['-1,-1', '1,-1', '-1,1', '1,1'];
    const hint = txt ? 'Drag to change text size' : 'Drag to resize (Shift keeps proportions)';
    d.innerHTML =
      (txt ? '<div class="tc"></div>' : `<img src="${a!.out}" alt="">`) +
      `<button class="x" title="Delete">${ICONS.x}</button><span class="rh" title="Drag to rotate">${ICONS.rot}</span>` +
      corners.map((k) => `<span class="hd" data-c="${k}" title="${hint}"></span>`).join('');
    d.style.transform = `rotate(${it.r || 0}deg)`;
    const tc = d.querySelector<HTMLElement>('.tc');
    if (it.kind === 'text' && tc) {
      tc.textContent = it.text;
      styleText(tc, it);
    } else {
      const { w, h } = itemSize(it);
      d.style.width = `${w * S.scale}px`;
      d.style.height = `${h * S.scale}px`;
    }
    pg.appendChild(d);
    if (txt) {
      it.w = d.offsetWidth / S.scale;
      it.h = d.offsetHeight / S.scale;
    }
    const { w, h } = itemSize(it);
    it.x = clamp(it.x, 0, Math.max(0, pd.w - w));
    it.y = clamp(it.y, 0, Math.max(0, pd.h - h));
    d.style.left = `${it.x * S.scale}px`;
    d.style.top = `${it.y * S.scale}px`;
    bindItem(it, d, tc, pd);
  }
  ui();
}

function selectEl(it: Item, d: HTMLElement): void {
  if (S.sel === it.id) return;
  S.sel = it.id;
  document.querySelectorAll('.it.s').forEach((n) => n.classList.remove('s'));
  d.classList.add('s');
  ui();
}

function bindItem(it: Item, d: HTMLElement, tc: HTMLElement | null, pd: PageSize): void {
  const txt = it.kind === 'text';
  d.querySelector<HTMLElement>('.x')!.onclick = (e) => {
    e.stopPropagation();
    deleteItem(it.id);
  };

  const rh = d.querySelector<HTMLElement>('.rh')!;
  rh.onpointerdown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    rh.setPointerCapture(e.pointerId);
    const r = d.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    rh.onpointermove = (m) => {
      const raw = (Math.atan2(m.clientY - cy, m.clientX - cx) * 180) / Math.PI + 90;
      setRotation(it, snapRotation(raw, m.shiftKey), d);
    };
    rh.onpointerup = () => {
      rh.onpointermove = rh.onpointerup = null;
      commit();
    };
  };

  d.querySelectorAll<HTMLElement>('.hd').forEach((hd) => {
    hd.onpointerdown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      hd.setPointerCapture(e.pointerId);
      const [sx = 1, sy = 1] = (hd.dataset.c ?? '1,1').split(',').map(Number);
      const { w: w0, h: h0 } = itemSize(it);
      const start = { x: it.x, y: it.y, w: w0, h: h0, r: it.r || 0 };
      const fs0 = it.kind === 'text' ? it.fs : 0;
      const mx = e.clientX;
      const my = e.clientY;
      hd.onpointermove = (m) => {
        const n = resizeFromCorner(
          start,
          sx,
          sy,
          (m.clientX - mx) / S.scale,
          (m.clientY - my) / S.scale,
          m.shiftKey || txt,
        );
        it.x = n.x;
        it.y = n.y;
        if (it.kind === 'text') {
          it.fs = Math.max(4, +((fs0 * n.h) / h0).toFixed(1));
          if (tc) styleText(tc, it);
          if (S.sel === it.id) byId<HTMLInputElement>('tSize').value = String(Math.round(it.fs));
        } else {
          it.w = n.w;
          it.h = n.h;
          d.style.width = `${n.w * S.scale}px`;
          d.style.height = `${n.h * S.scale}px`;
        }
        d.style.left = `${it.x * S.scale}px`;
        d.style.top = `${it.y * S.scale}px`;
      };
      hd.onpointerup = () => {
        hd.onpointermove = hd.onpointerup = null;
        drawItems();
        commit();
      };
    };
  });

  if (it.kind === 'text')
    d.ondblclick = (e) => {
      e.stopPropagation();
      selectEl(it, d);
      startEdit(it);
    };

  d.onpointerdown = (e) => {
    if ((e.target as HTMLElement).closest('.x,.rh,.hd') || S.editing === it.id) return;
    e.preventDefault();
    if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
    selectEl(it, d);
    d.setPointerCapture(e.pointerId);
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = it.x;
    const oy = it.y;
    const { w, h } = itemSize(it);
    let moved = false;
    d.onpointermove = (m) => {
      moved = true;
      it.x = clamp(ox + (m.clientX - sx) / S.scale, 0, pd.w - w);
      it.y = clamp(oy + (m.clientY - sy) / S.scale, 0, pd.h - h);
      d.style.left = `${it.x * S.scale}px`;
      d.style.top = `${it.y * S.scale}px`;
    };
    d.onpointerup = () => {
      d.onpointermove = d.onpointerup = null;
      if (moved) commit();
    };
  };
}

export function setRotation(it: Item, ang: number, el?: HTMLElement): void {
  it.r = +normalizeAngle(ang).toFixed(1);
  const e = el ?? document.querySelector<HTMLElement>(`.it[data-id="${it.id}"]`);
  if (e) e.style.transform = `rotate(${it.r}deg)`;
}

export function deleteItem(id: number): void {
  S.items = S.items.filter((i) => i.id !== id);
  if (S.sel === id) S.sel = null;
  drawItems();
  commit();
}

/** Copies the selected item, with position, size and rotation, to every other page that lacks it. */
export function copySelectedToAllPages(): void {
  const it = selectedItem();
  if (!it) return;
  const same = (o: Item) =>
    o.kind === it.kind &&
    (o.kind === 'img' ? o.t : undefined) === (it.kind === 'img' ? it.t : undefined) &&
    (o.kind === 'text' ? o.text : undefined) === (it.kind === 'text' ? it.text : undefined) &&
    Math.abs(o.x - it.x) < 1 &&
    Math.abs(o.y - it.y) < 1;
  for (const p of S.pord) {
    if (p !== it.p && !S.items.some((o) => o.p === p && same(o))) S.items.push({ ...it, id: S.uid++, p });
  }
  drawItems();
  commit();
  toast('Copied to all pages');
}

export function clearAll(): void {
  S.items = [];
  S.strokes = [];
  S.sel = null;
}
