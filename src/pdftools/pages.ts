/** Insert blank page and Duplicate pages: each is one undo step, like any other page change. */
import { S, type Item, type Stroke } from '../state';
import { toast } from '../ui/dom';
import { pageRef, type Source } from '../document/sources';
import { openDocuments } from '../viewer/viewer';
import { insertAfter, interleaveCopies } from './pageOrder';

const A4: [number, number] = [595.28, 841.89];

/**
 * Adds a blank page after `after` (or at the end), the same size as that page as it is shown, so a
 * landscape page gets a landscape blank.
 */
export async function insertBlankPage(after: number | null): Promise<void> {
  const like = after !== null ? S.pages[after] : S.pages[S.pord[S.pord.length - 1] ?? -1];
  const size: [number, number] = like ? [like.w, like.h] : A4;
  try {
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    doc.addPage(size);
    const bytes = await doc.save();
    await openDocuments([{ name: 'blank.pdf', bytes }], {
      append: true,
      place: (keys) => {
        S.pord = insertAfter(S.pord, after, keys);
      },
      message: 'Blank page added. Use Undo to remove it.',
    });
  } catch (err) {
    console.error('Could not add a blank page', err);
    toast('Could not add a blank page');
  }
}

/** Copies of the pages as they came from their files; what was placed or drawn on them is copied after. */
async function rawPages(keys: readonly number[]): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const loaded = new Map<Source, import('pdf-lib').PDFDocument>();
  for (const p of keys) {
    const ref = pageRef(p);
    if (!ref) throw new Error(`Page ${p + 1} is not part of the open document`);
    if (ref.source.locked) throw new Error('this PDF is protected, so its pages cannot be copied');
    let from = loaded.get(ref.source);
    if (!from) {
      from = await PDFDocument.load(ref.source.bytes);
      loaded.set(ref.source, from);
    }
    const [page] = await out.copyPages(from, [ref.index]);
    out.addPage(page);
  }
  return out.save();
}

function copyOverlays(from: number, to: number): void {
  const items: Item[] = S.items
    .filter((it) => it.p === from)
    .map((it) => ({ ...structuredClone(it), id: S.uid++, p: to }));
  const strokes: Stroke[] = S.strokes
    .filter((st) => st.p === from)
    .map((st) => ({ ...structuredClone(st), p: to }));
  S.items.push(...items);
  S.strokes.push(...strokes);
}

/** Puts a copy of each page right after it, with its turn and everything placed or drawn on it. */
export async function duplicatePages(keys: readonly number[]): Promise<void> {
  const order = S.pord.filter((p) => keys.includes(p));
  if (!order.length) return;
  try {
    const bytes = await rawPages(order);
    await openDocuments([{ name: 'copies.pdf', bytes }], {
      append: true,
      place: (copies) => {
        order.forEach((p, i) => {
          const c = copies[i]!;
          S.prot[c] = S.prot[p] ?? 0;
          copyOverlays(p, c);
        });
        S.pord = interleaveCopies(S.pord, order, copies);
      },
      message:
        order.length === 1
          ? 'Page duplicated. Use Undo to remove the copy.'
          : `${order.length} pages duplicated.`,
    });
  } catch (err) {
    console.error('Could not duplicate pages', err);
    toast(`Could not duplicate: ${err instanceof Error ? err.message : String(err)}`);
  }
}
