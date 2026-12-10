/** A page range typed by the user, as 1-based page numbers (inclusive). */
export interface PageRange {
  from: number;
  to: number;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const MAX_INPUT = 2000;

/**
 * Parses text like "1-3, 7" or "4 6 9" into ranges of page numbers between 1 and `count`. A reversed range
 * ("5-3") is read as 3-5. Each comma-separated part is one range, so the result can also describe split
 * parts. Spaces between single numbers ("4 6 9") make separate ranges too.
 */
export function parsePageRangeList(text: string, count: number): ParseResult<PageRange[]> {
  if (!Number.isInteger(count) || count < 1) return { ok: false, error: 'The document has no pages' };
  if (text.length > MAX_INPUT) return { ok: false, error: 'That list is too long' };
  const parts = text
    .split(/[,;]/)
    .flatMap((part) =>
      part
        .trim()
        .replace(/\s*[-–]\s*/g, '-')
        .split(/\s+/),
    )
    .filter((t) => t !== '');
  if (!parts.length) return { ok: false, error: 'Type page numbers, for example 1-3, 7' };
  const ranges: PageRange[] = [];
  for (const part of parts) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(part);
    if (!m) return { ok: false, error: `"${part}" is not a page number or range` };
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    if (from < 1 || to > count) {
      return { ok: false, error: count === 1 ? 'There is only page 1' : `Pages go from 1 to ${count}` };
    }
    ranges.push({ from, to });
  }
  return { ok: true, value: ranges };
}

/** Parses "1-3, 7" into sorted, unique 0-based positions in the page order. */
export function parsePageRanges(text: string, count: number): ParseResult<number[]> {
  const r = parsePageRangeList(text, count);
  if (!r.ok) return r;
  const set = new Set<number>();
  for (const { from, to } of r.value) for (let n = from; n <= to; n++) set.add(n - 1);
  return { ok: true, value: [...set].sort((a, b) => a - b) };
}

/** Writes sorted 0-based positions back as short text, e.g. [0, 1, 2, 6] -> "1-3, 7". */
export function formatPageRanges(positions: readonly number[]): string {
  const sorted = [...new Set(positions)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    const a = sorted[i]! + 1;
    const b = sorted[j]! + 1;
    out.push(a === b ? `${a}` : `${a}-${b}`);
    i = j + 1;
  }
  return out.join(', ');
}

/**
 * Moves the `moving` pages to the gap before position `target` of `order` (0..order.length), keeping
 * their order as it was in `order`. Positions are counted in the order before the move.
 */
export function movePages<T>(order: readonly T[], moving: ReadonlySet<T>, target: number): T[] {
  if (!Number.isInteger(target) || target < 0 || target > order.length) {
    throw new RangeError(`Drop position ${target} is outside 0..${order.length}`);
  }
  const moved = order.filter((p) => moving.has(p));
  if (!moved.length) return [...order];
  const before = order.slice(0, target).filter((p) => !moving.has(p));
  const after = order.slice(target).filter((p) => !moving.has(p));
  return [...before, ...moved, ...after];
}

/** Splits a page order into parts of `size` pages; the last part may be shorter. */
export function splitEvery<T>(order: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1)
    throw new RangeError('Pages per part must be a whole number from 1');
  const parts: T[][] = [];
  for (let i = 0; i < order.length; i += size) parts.push(order.slice(i, i + size));
  return parts;
}

const baseName = (name: string): string => name.replace(/\.pdf$/i, '') || 'document';

/** "report.pdf" and pages 4, 6, 9 -> "report-pages-4-6-9.pdf"; more than five pages -> "report-selected-pages.pdf". */
export function selectedFileName(name: string, pageNumbers: readonly number[]): string {
  const nums = [...pageNumbers].sort((a, b) => a - b);
  const tail =
    nums.length === 1
      ? `page-${nums[0]}`
      : nums.length >= 2 && nums.length <= 5
        ? `pages-${nums.join('-')}`
        : 'selected-pages';
  return `${baseName(name)}-${tail}.pdf`;
}

/** "report.pdf", part 1 -> "report-part-1.pdf". */
export const partFileName = (name: string, part: number): string => `${baseName(name)}-part-${part}.pdf`;

const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_NAME = 200;

/**
 * Checks a file name typed by the user and returns it with ".pdf". Rejects characters and names that
 * Windows does not allow, so the same name works for the desktop build too. A typed ".pdf" is not doubled.
 */
export function cleanFileName(input: string): ParseResult<string> {
  // Invisible control characters (e.g. from a paste) are dropped rather than reported.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point here
  const typed = input.replace(/[\u0000-\u001f\u007f]/g, '');
  if (/[<>:"/\\|?*]/.test(typed)) {
    return { ok: false, error: 'A file name cannot contain < > : " / \\ | ? *' };
  }
  // Windows drops trailing dots and spaces, so they are removed here to keep the name predictable.
  const base = typed
    .trim()
    .replace(/(\.pdf)+$/i, '')
    .replace(/[. ]+$/, '');
  if (!base) return { ok: false, error: 'Type a file name' };
  if (RESERVED_NAMES.test(base)) return { ok: false, error: `"${base}" cannot be used as a file name` };
  if (base.length > MAX_NAME) return { ok: false, error: `Use at most ${MAX_NAME} characters` };
  return { ok: true, value: `${base}.pdf` };
}
