import { S } from '../state';
import { keyOf, pageRef, proxyOf, type Source } from '../document/sources';
import { platform } from '../platform';
import { confirmDialog } from '../ui/confirm';
import { toast } from '../ui/dom';
import { scrollToPage } from './navigation';
import { currentPage } from '../ui/statusbar';

/** A destination inside a PDF: a named one, or [page, {name: 'XYZ' | 'Fit' | ...}, ...coordinates]. */
export type PdfDest = string | unknown[] | null | undefined;

interface RefLike {
  num: number;
  gen: number;
}
const isRef = (x: unknown): x is RefLike =>
  typeof x === 'object' && x !== null && typeof (x as RefLike).num === 'number';

/** Vertical position (points from the displayed top) a destination asks for, or 0 for the page top. */
function destTop(p: number, explicit: unknown[]): number {
  const kind = (explicit[1] as { name?: string } | undefined)?.name;
  const page = proxyOf(p);
  if (!page) return 0;
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + (S.prot[p] ?? 0)) % 360 });
  let x: number | null = null;
  let y: number | null = null;
  if (kind === 'XYZ') [x, y] = [explicit[2] as number | null, explicit[3] as number | null];
  else if (kind === 'FitH' || kind === 'FitBH') y = explicit[2] as number | null;
  if (typeof y !== 'number') return 0;
  const [, top] = vp.convertToViewportPoint(typeof x === 'number' ? x : 0, y);
  return Math.max(0, top ?? 0);
}

/** Shows the place a link or bookmark points to, in the open document. */
export async function goToDest(source: Source, dest: PdfDest): Promise<void> {
  try {
    const explicit = typeof dest === 'string' ? await source.pdf.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || !explicit.length) throw new Error(`Unknown destination ${String(dest)}`);
    const target: unknown = explicit[0];
    const index = isRef(target)
      ? await source.pdf.getPageIndex(target)
      : typeof target === 'number'
        ? target
        : -1;
    const p = keyOf(source, index);
    if (p == null || !S.pord.includes(p)) {
      toast('That page is not in this document any more');
      return;
    }
    scrollToPage(p, destTop(p, explicit));
  } catch (err) {
    console.warn('Could not follow a link inside the PDF', err);
    toast('This link points to a place the PDF does not have');
  }
}

/** Named actions some PDFs use for page navigation buttons. */
export function runNamedAction(action: string): void {
  const p = currentPage();
  const i = p == null ? 0 : S.pord.indexOf(p);
  const last = S.pord.length - 1;
  const to: Record<string, number> = { NextPage: i + 1, PrevPage: i - 1, FirstPage: 0, LastPage: last };
  const n = to[action];
  if (n == null) return;
  const key = S.pord[Math.min(last, Math.max(0, n))];
  if (key != null) scrollToPage(key);
}

/** Links leave the app, so the user sees where one goes before it opens. */
export async function openExternal(url: string): Promise<void> {
  const ok = await confirmDialog({
    title: 'Open this link?',
    text: `It opens outside Dura Format: ${url}`,
    ok: 'Open link',
  });
  if (!ok) return;
  try {
    await platform().openLink(url);
  } catch (err) {
    console.error('Could not open a link', err);
    toast('Could not open this link');
  }
}

/** The source file page key p belongs to. */
export const sourceOf = (p: number): Source | undefined => pageRef(p)?.source;
