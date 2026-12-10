/**
 * Turns the positioned text pieces pdf.js reads from a page into lines, paragraphs (Word) and a grid of
 * cells (Excel). PDFs store no paragraphs or tables, only text at positions, so this is a best guess
 * based on gaps: a wide gap inside a line starts a new column, a tall gap between lines a new paragraph.
 */

export type Matrix = readonly [number, number, number, number, number, number];

/** One run of text on the page, in top-down page points (as shown, rotation applied). */
export interface Glyph {
  str: string;
  /** Left end of the baseline. */
  x: number;
  /** Baseline, measured from the top of the page. */
  y: number;
  /** Advance width in points. */
  w: number;
  /** Font size in points. */
  size: number;
}

/** Part of a line between two wide gaps: one cell of a table row, or the whole line of normal text. */
export interface Segment {
  x0: number;
  x1: number;
  text: string;
}

export interface Line {
  y: number;
  size: number;
  segments: Segment[];
}

/** A gap wider than this many font sizes splits a line into columns. Word spaces are about 0.25-0.6. */
const COLUMN_GAP = 1.2;
/** A gap wider than this many font sizes needs a space when the PDF did not store one. */
const WORD_GAP = 0.15;

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/**
 * Places a pdf.js text item on the displayed page. `viewport` is the page viewport's transform at
 * scale 1, which maps PDF space (y up) to the shown page (y down, rotation applied).
 */
export function toGlyph(
  item: { str: string; transform: readonly number[]; width: number },
  viewport: readonly number[],
): Glyph | null {
  // Some PDFs map glyphs to control codes; Word and Excel files cannot contain them.
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  const str = item.str.replace(/[\0-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  if (!str.trim() || item.transform.length !== 6 || viewport.length !== 6) return null;
  const m = multiply(viewport as unknown as Matrix, item.transform as unknown as Matrix);
  const size = Math.hypot(m[2], m[3]);
  if (!Number.isFinite(m[4]) || !Number.isFinite(m[5]) || !(size > 0)) return null;
  return { str, x: m[4], y: m[5], w: Math.max(0, item.width || 0), size };
}

/** Groups glyphs whose baselines are within half a font size of each other, top to bottom. */
export function groupLines(glyphs: readonly Glyph[]): Line[] {
  const sorted = [...glyphs].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Glyph[][] = [];
  let row: Glyph[] = [];
  let rowY = 0;
  let rowSize = 0;
  for (const g of sorted) {
    if (row.length && Math.abs(g.y - rowY) <= 0.5 * Math.min(g.size, rowSize)) {
      row.push(g);
      continue;
    }
    if (row.length) rows.push(row);
    row = [g];
    rowY = g.y;
    rowSize = g.size;
  }
  if (row.length) rows.push(row);
  return rows.map((r) => {
    r.sort((a, b) => a.x - b.x);
    const size = Math.max(...r.map((g) => g.size));
    return { y: r[0]!.y, size, segments: segmentLine(r) };
  });
}

function segmentLine(glyphs: readonly Glyph[]): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  for (const g of glyphs) {
    const gap = cur ? g.x - cur.x1 : 0;
    if (!cur || gap > COLUMN_GAP * g.size) {
      cur = { x0: g.x, x1: g.x + g.w, text: g.str };
      out.push(cur);
      continue;
    }
    const needsSpace = gap > WORD_GAP * g.size && !/\s$/.test(cur.text) && !/^\s/.test(g.str);
    cur.text += (needsSpace ? ' ' : '') + g.str;
    cur.x1 = Math.max(cur.x1, g.x + g.w);
  }
  for (const s of out) s.text = s.text.replace(/\s+/g, ' ').trim();
  return out.filter((s) => s.text);
}

export interface Paragraph {
  /** Text of the paragraph; table-like lines keep their columns separated by tabs. */
  text: string;
  /** Left edge of the paragraph in points. */
  x: number;
  /** Positions (points) of the 2nd, 3rd… column of a table-like line, for Word tab stops. */
  tabs: number[];
  size: number;
  /** Empty space above the paragraph in points (beyond normal line spacing). */
  spaceBefore: number;
}

const lineText = (l: Line): string => l.segments.map((s) => s.text).join('\t');
const left = (l: Line): number => l.segments[0]!.x0;
const right = (l: Line): number => l.segments[l.segments.length - 1]!.x1;

/**
 * Joins lines into paragraphs. A new paragraph starts after a tall gap, at a change of font size or
 * indent, after a line that ends well short of the text's right edge, at a bullet, and at every
 * table-like (multi-column) line, which always stays a paragraph of its own.
 */
export function paragraphs(lines: readonly Line[]): Paragraph[] {
  const out: Paragraph[] = [];
  // Measured on plain lines only: a table often reaches further right than the text around it.
  const prose = lines.filter((l) => l.segments.length === 1);
  const textRight = Math.max(0, ...prose.map(right));
  const textLeft = Math.min(...prose.map(left));
  const width = textRight - textLeft;
  let prev: Line | null = null;
  let cur: Paragraph | null = null;
  for (const l of lines) {
    const gap = prev ? l.y - prev.y : 0;
    const startsNew =
      !prev ||
      !cur ||
      l.segments.length > 1 ||
      prev.segments.length > 1 ||
      gap > 1.6 * Math.max(l.size, prev.size) ||
      Math.abs(l.size - prev.size) > 0.15 * prev.size ||
      Math.abs(left(l) - left(prev)) > l.size ||
      right(prev) < textRight - 0.15 * width ||
      /^([•●▪◦‣\-–*]|\d{1,3}[.)]|[a-z][.)])\s/i.test(lineText(l));
    if (startsNew) {
      cur = {
        text: lineText(l),
        x: left(l),
        tabs: l.segments.slice(1).map((s) => s.x0),
        size: l.size,
        spaceBefore: prev ? Math.max(0, gap - 1.2 * l.size) : 0,
      };
      out.push(cur);
    } else {
      // A hyphen at the end of a line usually joins a word split across lines; keep it, add no space.
      cur!.text += (/\p{L}-$/u.test(cur!.text) ? '' : ' ') + lineText(l);
    }
    prev = l;
  }
  return out;
}

export type Cell = string | number | null;

/**
 * Column positions of a page: the x-ranges covered by the cells of its multi-column lines. A range must
 * be covered by enough rows, so one wide cell (a title spanning a table) does not merge two columns.
 */
export function columnRanges(lines: readonly Line[]): Array<[number, number]> {
  const rows = lines.filter((l) => l.segments.length > 1);
  if (!rows.length) return [];
  const minCover = Math.max(1, Math.floor(rows.length * 0.1));
  const lo = Math.floor(Math.min(...rows.map(left)));
  const hi = Math.ceil(Math.max(...rows.map(right)));
  const cover = new Uint16Array(hi - lo + 1);
  for (const r of rows)
    for (const s of r.segments) for (let x = Math.floor(s.x0); x < Math.ceil(s.x1); x++) cover[x - lo]!++;
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= cover.length; i++) {
    const on = i < cover.length && cover[i]! >= minCover;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push([start + lo, i + lo]);
      start = -1;
    }
  }
  return out;
}

function columnOf(x: number, cols: ReadonlyArray<[number, number]>): number {
  let best = 0;
  let bestDist = Infinity;
  cols.forEach(([a, b], i) => {
    const d = x < a ? a - x : x > b ? x - b : 0;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

/** One row per line, each cell in its column; a blank row marks a tall gap between blocks of text. */
export function tableRows(lines: readonly Line[]): Cell[][] {
  const cols = columnRanges(lines);
  const n = Math.max(1, cols.length);
  const out: Cell[][] = [];
  let prev: Line | null = null;
  for (const l of lines) {
    if (prev && out.length && l.y - prev.y > 2.2 * Math.max(l.size, prev.size)) out.push([]);
    const row: string[] = Array.from({ length: n }, () => '');
    for (const s of l.segments) {
      const c = cols.length ? columnOf(s.x0, cols) : 0;
      row[c] = row[c] ? `${row[c]} ${s.text}` : s.text;
    }
    let last = row.length;
    while (last > 0 && !row[last - 1]) last--;
    out.push(row.slice(0, last).map((t) => (t ? cellValue(t) : null)));
    prev = l;
  }
  return out;
}

const WESTERN = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const INDIAN = /^\d{1,3}(,\d{2})+,\d{3}(\.\d+)?$/;
const PLAIN = /^\d+(\.\d+)?$/;

/**
 * Text that is clearly an amount becomes a number, so Excel can add it up: "1,234.50", "1,23,456",
 * "-12", "(250.00)". Anything that might be a code is left as text: leading zeros ("007"), more than 15
 * digits (account and phone numbers), dates, percentages.
 */
export function cellValue(text: string): string | number {
  const t = text.trim();
  let body = t;
  let sign = 1;
  if (/^\(.*\)$/.test(body)) {
    body = body.slice(1, -1);
    sign = -1;
  } else if (/^[-+]/.test(body)) {
    if (body[0] === '-') sign = -1;
    body = body.slice(1);
  }
  if (!(WESTERN.test(body) || INDIAN.test(body) || PLAIN.test(body))) return t;
  const digits = body.replace(/[,.]/g, '');
  if (digits.length > 15 || /^0\d/.test(body)) return t;
  const n = sign * Number(body.replace(/,/g, ''));
  if (!Number.isFinite(n)) return t;
  return n === 0 ? 0 : n;
}
