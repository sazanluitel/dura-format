import { AbortException, TextLayer, type PDFPageProxy } from 'pdfjs-dist';
import { S } from '../state';
import { proxyOf } from '../document/sources';
import { pageText } from './pageText';
import { goToDest, openExternal, runNamedAction, sourceOf, type PdfDest } from './links';

/**
 * Layers over a rendered page: the PDF's text (invisible, for selecting and copying, and for Find
 * highlights) and its links. Built once per page and rotation; zoom only changes a CSS variable.
 */
interface Overlay {
  el: HTMLElement;
  rot: number;
  text: HTMLElement;
  links: HTMLElement;
  layer: TextLayer | null;
}

const overlays = new Map<number, Overlay>();
const readyListeners = new Set<(p: number) => void>();

/** Called when a page's text layer is ready, so Find can highlight in it. */
export function onTextLayerReady(fn: (p: number) => void): void {
  readyListeners.add(fn);
}

/** The text layer of page p and its one element per text item, when that page has one. */
export function textLayerOf(p: number): { el: HTMLElement; divs: readonly HTMLElement[] } | null {
  const o = overlays.get(p);
  return o?.layer ? { el: o.text, divs: o.layer.textDivs } : null;
}

interface LinkAnnotation {
  subtype: string;
  rect: number[];
  url?: string;
  dest?: PdfDest;
  action?: string;
}

async function addLinks(o: Overlay, p: number, page: PDFPageProxy): Promise<void> {
  const annots = (await page.getAnnotations({ intent: 'display' })) as LinkAnnotation[];
  if (overlays.get(p) !== o) return;
  const vp = page.getViewport({ scale: 1, rotation: o.rot });
  for (const a of annots) {
    if (a.subtype !== 'Link' || !(a.url || a.dest || a.action)) continue;
    if (a.rect.length < 4) continue;
    const [x1, y1] = vp.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as [number, number];
    const [x2, y2] = vp.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as [number, number];
    const link = document.createElement('div');
    link.className = 'lnk';
    link.setAttribute('role', 'link');
    link.title = a.url ?? 'Go to another place in this document';
    // Percentages of the displayed page, so links follow the zoom without being rebuilt.
    Object.assign(link.style, {
      left: `${(Math.min(x1, x2) / vp.width) * 100}%`,
      top: `${(Math.min(y1, y2) / vp.height) * 100}%`,
      width: `${(Math.abs(x2 - x1) / vp.width) * 100}%`,
      height: `${(Math.abs(y2 - y1) / vp.height) * 100}%`,
    });
    link.onclick = (e) => {
      e.stopPropagation();
      const source = sourceOf(p);
      if (a.url) void openExternal(a.url);
      else if (a.dest && source) void goToDest(source, a.dest);
      else if (a.action) runNamedAction(a.action);
    };
    o.links.appendChild(link);
  }
}

/** Adds the text and link layers to page p's element if it does not have current ones. */
export async function addOverlays(p: number, el: HTMLElement, rot: number): Promise<void> {
  const cur = overlays.get(p);
  if (cur && cur.el === el && cur.rot === rot) return;
  if (cur) removeOverlays(p);
  const page = proxyOf(p);
  if (!page) return;
  const text = document.createElement('div');
  text.className = 'textLayer';
  const links = document.createElement('div');
  links.className = 'links';
  // While dragging a selection, the end-of-content block covers the page so the selection stays inside it.
  text.addEventListener('pointerdown', () => {
    text.classList.add('selecting');
    addEventListener('pointerup', () => text.classList.remove('selecting'), { once: true });
  });
  const o: Overlay = { el, rot, text, links, layer: null };
  overlays.set(p, o);
  el.append(text, links);
  void addLinks(o, p, page).catch((err: unknown) =>
    console.warn(`Could not read the links of page ${p + 1}`, err),
  );
  try {
    const content = await pageText(p);
    if (overlays.get(p) !== o) return;
    const layer = new TextLayer({
      textContentSource: content,
      container: text,
      viewport: page.getViewport({ scale: S.scale, rotation: rot }),
    });
    o.layer = layer;
    await layer.render();
    const end = document.createElement('div');
    end.className = 'endOfContent';
    text.appendChild(end);
  } catch (err) {
    if (!(err instanceof AbortException)) console.warn(`Could not add the text of page ${p + 1}`, err);
    return;
  }
  if (overlays.get(p) !== o) return;
  for (const fn of readyListeners) fn(p);
}

export function removeOverlays(p: number): void {
  const o = overlays.get(p);
  if (!o) return;
  o.layer?.cancel();
  o.text.remove();
  o.links.remove();
  overlays.delete(p);
}
