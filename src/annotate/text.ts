import { FONTS, S, type TextItem } from '../state';
import { commit } from '../actions';
import { drawItems } from '../items/items';
import { setTool } from '../ui/toolbar';

export function addText(pi: number, x: number, y: number): void {
  const it: TextItem = {
    id: S.uid++,
    kind: 'text',
    p: pi,
    r: 0,
    x,
    y: y - S.fs * 0.62,
    text: '',
    fs: S.fs,
    color: S.color,
    font: S.font,
    bold: S.bold,
  };
  S.items.push(it);
  S.sel = it.id;
  setTool('select');
  drawItems();
  startEdit(it);
}

export function styleText(tc: HTMLElement, it: TextItem): void {
  Object.assign(tc.style, {
    fontSize: `${it.fs * S.scale}px`,
    color: it.color,
    fontFamily: FONTS[it.font],
    fontWeight: it.bold ? '700' : '400',
  });
}

export function startEdit(it: TextItem): void {
  const d = document.querySelector<HTMLElement>(`.it[data-id="${it.id}"]`);
  const tc = d?.querySelector<HTMLElement>('.tc');
  if (!d || !tc) return;
  S.editing = it.id;
  tc.contentEditable = 'true';
  tc.focus();
  const range = document.createRange();
  range.selectNodeContents(tc);
  const sel = getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  tc.oninput = () => {
    it.w = d.offsetWidth / S.scale;
    it.h = d.offsetHeight / S.scale;
  };
  tc.onblur = () => {
    tc.contentEditable = 'false';
    S.editing = null;
    const v = tc.innerText.replace(/\n$/, '');
    if (!v.trim()) {
      S.items = S.items.filter((i) => i.id !== it.id);
      if (S.sel === it.id) S.sel = null;
      drawItems();
      if (it.text) commit();
      return;
    }
    if (v !== it.text) {
      it.text = v;
      drawItems();
      commit();
    } else drawItems();
  };
}

export const fontSpec = (it: TextItem, px: number): string =>
  `${it.bold ? 700 : 400} ${px}px ${FONTS[it.font]}`;

/** Draws a text item's lines with its top-left corner at the origin, at k pixels per point. */
export function drawTextItem(x: CanvasRenderingContext2D, it: TextItem, k: number): void {
  x.save();
  x.font = fontSpec(it, it.fs * k);
  x.fillStyle = it.color;
  x.textBaseline = 'middle';
  it.text
    .split('\n')
    .forEach((line, i) => x.fillText(line, 0.15 * it.fs * k, (0.1 + (i + 0.5) * 1.25) * it.fs * k));
  x.restore();
}

/** Renders a text item at 4x so any font, including Devanagari, looks exactly as on screen. */
export function textPng(it: TextItem): string {
  const k = 4;
  const c = document.createElement('canvas');
  c.width = Math.ceil((it.w ?? 0) * k);
  c.height = Math.ceil((it.h ?? 0) * k);
  const x = c.getContext('2d');
  if (!x) throw new Error('Canvas is not available');
  drawTextItem(x, it, k);
  return c.toDataURL('image/png');
}
