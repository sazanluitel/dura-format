import { S } from '../state';
import { toast } from '../ui/dom';
import { platform } from '../platform';
import { proxyOf } from '../document/sources';
import { groupLines, paragraphs, tableRows, toGlyph, type Glyph, type Line } from './textLayout';
import { buildXlsx, type Sheet } from './xlsx';
import { officeFileName } from './imageMath';

interface PageText {
  /** Page number as shown (1-based, in the current order). */
  n: number;
  w: number;
  h: number;
  lines: Line[];
}

export const NO_TEXT_MESSAGE =
  'these pages have no text to convert. They look like scans or pictures: save them as PDF, JPG or PNG instead.';

/** Reads the text of each page as shown (current order and rotation), one page at a time. */
async function readPages(pages: readonly number[]): Promise<PageText[]> {
  if (!pages.length) throw new Error('there are no pages to convert');
  const out: PageText[] = [];
  for (const [i, p] of pages.entries()) {
    const page = proxyOf(p);
    if (!page) throw new Error(`page ${p + 1} is not part of the open document`);
    if (pages.length > 10 && i % 10 === 0) toast(`Reading page ${i + 1} of ${pages.length}…`);
    const rotation = (page.rotate + (S.prot[p] ?? 0)) % 360;
    const vp = page.getViewport({ scale: 1, rotation });
    const content = await page.getTextContent();
    const glyphs: Glyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const g = toGlyph(item, vp.transform);
      if (g) glyphs.push(g);
    }
    out.push({ n: S.pord.indexOf(p) + 1, w: vp.width, h: vp.height, lines: groupLines(glyphs) });
  }
  if (out.every((pt) => !pt.lines.length)) throw new Error(NO_TEXT_MESSAGE);
  return out;
}

function reportSaved(pages: readonly PageText[], name: string | null): void {
  if (!name) return;
  const empty = pages.filter((pt) => !pt.lines.length).length;
  const tail = empty ? ` (${empty === 1 ? '1 page has' : `${empty} pages have`} no text)` : '';
  toast(`Saved ${name}${tail}`);
}

/** One sheet per page; columns are guessed from the gaps between pieces of text. */
export async function savePagesAsExcel(pages: readonly number[]): Promise<void> {
  const read = await readPages(pages);
  const sheets: Sheet[] = read
    .filter((pt) => pt.lines.length)
    .map((pt) => ({ name: `Page ${pt.n}`, rows: tableRows(pt.lines) }));
  reportSaved(read, await platform().saveCopy(buildXlsx(sheets), officeFileName(S.name, 'xlsx')));
}

/** Plain UTF-8 text, page by page; columns keep a tab between them. Line breaks are CRLF for Notepad. */
export function pagesText(read: readonly { n: number; lines: Line[] }[]): string {
  return read
    .map((pt) => {
      const body = paragraphs(pt.lines)
        .map((p) => p.text)
        .join('\r\n\r\n');
      return `Page ${pt.n}\r\n\r\n${body || '(no text on this page)'}`;
    })
    .join('\r\n\r\n\r\n');
}

export async function savePagesAsText(pages: readonly number[]): Promise<void> {
  const read = await readPages(pages);
  const bytes = new TextEncoder().encode(pagesText(read) + '\r\n');
  reportSaved(read, await platform().saveCopy(bytes, officeFileName(S.name, 'txt')));
}

const twip = (pt: number): number => Math.max(0, Math.round(pt * 20));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The usual text size of the document, so larger text can be marked as a heading. */
function bodySize(read: readonly PageText[]): number {
  const sizes: number[] = [];
  for (const pt of read)
    for (const l of pt.lines) {
      const chars = l.segments.reduce((n, s) => n + s.text.length, 0);
      for (let k = 0; k < Math.min(chars, 200); k++) sizes.push(l.size);
    }
  sizes.sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)] ?? 12;
}

/**
 * One Word section per page with the page's size, so page breaks and orientation match the PDF. Text
 * becomes editable paragraphs; table-like lines keep their columns with tab stops. Placed images,
 * drawings and the PDF's own pictures are not included.
 */
export async function savePagesAsWord(pages: readonly number[]): Promise<void> {
  const read = await readPages(pages);
  const { Document, Packer, PageOrientation, Paragraph, Tab, TabStopType, TextRun } = await import('docx');
  const body = bodySize(read);
  const sections = read.map((pt) => {
    const minX = Math.min(...pt.lines.map((l) => l.segments[0]!.x0));
    const maxX = Math.max(0, ...pt.lines.map((l) => l.segments[l.segments.length - 1]!.x1));
    const first = pt.lines[0];
    const margin = {
      left: clamp(pt.lines.length ? minX : 72, 18, 108),
      right: clamp(pt.lines.length ? pt.w - maxX : 72, 18, 108),
      top: clamp(first ? first.y - first.size : 72, 18, 108),
      bottom: 36,
    };
    const children = paragraphs(pt.lines).map((para) => {
      const size = Math.round(clamp(para.size, 4, 72) * 2);
      const bold = para.size >= 1.25 * body;
      const parts = para.text.split('\t');
      return new Paragraph({
        indent: { left: twip(para.x - margin.left) },
        spacing: { before: twip(Math.min(para.spaceBefore, 72)) },
        tabStops: para.tabs.map((x) => ({ type: TabStopType.LEFT, position: twip(x - margin.left) })),
        children: parts.map(
          (t, i) => new TextRun(i ? { children: [new Tab(), t], size, bold } : { text: t, size, bold }),
        ),
      });
    });
    const landscape = pt.w > pt.h;
    return {
      properties: {
        page: {
          size: {
            width: twip(Math.min(pt.w, pt.h)),
            height: twip(Math.max(pt.w, pt.h)),
            orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
          },
          margin: {
            left: twip(margin.left),
            right: twip(margin.right),
            top: twip(margin.top),
            bottom: twip(margin.bottom),
          },
        },
      },
      children: children.length ? children : [new Paragraph({})],
    };
  });
  const blob = await Packer.toBlob(new Document({ sections }));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  reportSaved(read, await platform().saveCopy(bytes, officeFileName(S.name, 'docx')));
}
