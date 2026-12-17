/**
 * Text search over the PDF's own text items. A page's items are joined into one string so a match can
 * cross item boundaries; offsets map back to the items, which the text layer shows as one element each.
 */
export interface PageTextIndex {
  /** The items joined, normalised for search (same length as the original). */
  text: string;
  /** Where each item starts in `text`. */
  starts: number[];
  /** Length of each item. */
  lens: number[];
}

/**
 * Lower case and single spaces, without changing the length, so offsets stay valid. Characters whose
 * lower case has another length (rare, e.g. "İ") are kept as they are.
 */
export function normalizeText(s: string): string {
  let out = '';
  for (const ch of s) {
    if (/\s/.test(ch)) {
      out += ' '.repeat(ch.length);
      continue;
    }
    const low = ch.toLowerCase();
    out += low.length === ch.length ? low : ch;
  }
  return out;
}

/** The query as it is searched for: trimmed, inner spaces collapsed, normalised. */
export function normalizeQuery(q: string): string {
  return normalizeText(q.trim().replace(/\s+/g, ' '));
}

export function indexItems(items: readonly { str: string; hasEOL?: boolean }[]): PageTextIndex {
  let text = '';
  const starts: number[] = [];
  const lens: number[] = [];
  for (const it of items) {
    starts.push(text.length);
    lens.push(it.str.length);
    text += it.str;
    // A line break between items reads as a space, so "end of" + "line" matches "of line".
    if (it.hasEOL && !/\s$/.test(it.str)) text += ' ';
  }
  return { text: normalizeText(text), starts, lens };
}

/** Start and end offsets of every match, left to right, not overlapping. */
export function findAll(text: string, query: string): [number, number][] {
  const out: [number, number][] = [];
  if (!query) return out;
  for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length))
    out.push([i, i + query.length]);
  return out;
}

/** The parts of each item a match [start, end) covers, as offsets inside the item. */
export function matchSegments(
  index: Pick<PageTextIndex, 'starts' | 'lens'>,
  start: number,
  end: number,
): { item: number; from: number; to: number }[] {
  const out: { item: number; from: number; to: number }[] = [];
  index.starts.forEach((s, item) => {
    const e = s + index.lens[item]!;
    const from = Math.max(start, s);
    const to = Math.min(end, e);
    if (to > from) out.push({ item, from: from - s, to: to - s });
  });
  return out;
}
