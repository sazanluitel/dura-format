import { describe, expect, it } from 'vitest';
import {
  cleanFileName,
  formatPageRanges,
  movePages,
  parsePageRangeList,
  parsePageRanges,
  partFileName,
  selectedFileName,
  splitEvery,
} from '../../src/organize/pageRanges';

const positions = (text: string, count = 12) => {
  const r = parsePageRanges(text, count);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const error = (text: string, count = 12) => {
  const r = parsePageRanges(text, count);
  return r.ok ? null : r.error;
};

describe('parsePageRanges', () => {
  it('reads single pages, ranges and mixed lists as 0-based positions', () => {
    expect(positions('4, 6, 9')).toEqual([3, 5, 8]);
    expect(positions('1-3, 7')).toEqual([0, 1, 2, 6]);
    expect(positions('4 6 9')).toEqual([3, 5, 8]);
    expect(positions(' 2 - 4 ;10')).toEqual([1, 2, 3, 9]);
    expect(positions('5–3')).toEqual([2, 3, 4]);
  });

  it('removes repeats and sorts', () => {
    expect(positions('9, 1-3, 2, 9')).toEqual([0, 1, 2, 8]);
  });

  it('accepts the first and last page and refuses pages outside the document', () => {
    expect(positions('1, 12')).toEqual([0, 11]);
    expect(error('0')).toMatch(/1 to 12/);
    expect(error('13')).toMatch(/1 to 12/);
    expect(error('3-20')).toMatch(/1 to 12/);
    expect(error('2', 1)).toMatch(/only page 1/);
  });

  it('refuses text that is not a page list', () => {
    expect(error('')).toMatch(/Type page numbers/);
    expect(error('  ,  ')).toMatch(/Type page numbers/);
    expect(error('abc')).toMatch(/"abc"/);
    expect(error('1-2-3')).toMatch(/"1-2-3"/);
    expect(error('-3')).toMatch(/"-3"/);
    expect(error('2.5')).toMatch(/"2.5"/);
    expect(error('9999999')).toMatch(/9999999/);
    expect(error('1,'.repeat(2000))).toMatch(/too long/);
  });

  it('refuses an empty document', () => {
    expect(error('1', 0)).toMatch(/no pages/);
  });
});

describe('parsePageRangeList', () => {
  it('keeps each part as its own range, in typed order', () => {
    const r = parsePageRangeList('4-6, 1-3, 9', 10);
    expect(r).toEqual({
      ok: true,
      value: [
        { from: 4, to: 6 },
        { from: 1, to: 3 },
        { from: 9, to: 9 },
      ],
    });
  });
});

describe('formatPageRanges', () => {
  it('writes positions back as short ranges', () => {
    expect(formatPageRanges([0, 1, 2, 6])).toBe('1-3, 7');
    expect(formatPageRanges([8, 3, 5])).toBe('4, 6, 9');
    expect(formatPageRanges([])).toBe('');
  });

  it('round-trips with parsePageRanges', () => {
    const p = [0, 2, 3, 4, 9, 11];
    expect(positions(formatPageRanges(p))).toEqual(p);
  });
});

describe('movePages', () => {
  const order = [0, 1, 2, 3, 4, 5];

  it('moves page 5 to the front', () => {
    expect(movePages(order, new Set([4]), 0)).toEqual([4, 0, 1, 2, 3, 5]);
  });

  it('moves a page to the end', () => {
    expect(movePages(order, new Set([1]), 6)).toEqual([0, 2, 3, 4, 5, 1]);
  });

  it('moves a selection as one block, keeping its order', () => {
    expect(movePages(order, new Set([4, 1]), 3)).toEqual([0, 2, 1, 4, 3, 5]);
    expect(movePages(order, new Set([5, 0]), 3)).toEqual([1, 2, 0, 5, 3, 4]);
  });

  it('leaves the order unchanged when dropped next to itself', () => {
    expect(movePages(order, new Set([2]), 2)).toEqual(order);
    expect(movePages(order, new Set([2]), 3)).toEqual(order);
    expect(movePages(order, new Set([2, 3]), 3)).toEqual(order);
  });

  it('works on page keys that are not positions', () => {
    expect(movePages([7, 3, 9, 1], new Set([9]), 0)).toEqual([9, 7, 3, 1]);
  });

  it('ignores pages that are not in the order', () => {
    expect(movePages(order, new Set([99]), 0)).toEqual(order);
  });

  it('refuses a drop position outside the order', () => {
    expect(() => movePages(order, new Set([1]), 7)).toThrow(RangeError);
    expect(() => movePages(order, new Set([1]), -1)).toThrow(RangeError);
    expect(() => movePages(order, new Set([1]), 1.5)).toThrow(RangeError);
  });

  it('does not change the input', () => {
    const copy = [...order];
    movePages(order, new Set([4]), 0);
    expect(order).toEqual(copy);
  });
});

describe('splitEvery', () => {
  it('splits into equal parts with a shorter last part', () => {
    expect(splitEvery([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(splitEvery([1, 2], 5)).toEqual([[1, 2]]);
    expect(splitEvery([], 2)).toEqual([]);
  });

  it('refuses part sizes below one or fractions', () => {
    expect(() => splitEvery([1], 0)).toThrow(RangeError);
    expect(() => splitEvery([1], 1.5)).toThrow(RangeError);
  });
});

describe('file names', () => {
  it('lists up to five page numbers in the name, sorted', () => {
    expect(selectedFileName('report.pdf', [9, 4, 6])).toBe('report-pages-4-6-9.pdf');
    expect(selectedFileName('report.pdf', [7])).toBe('report-page-7.pdf');
    expect(selectedFileName('Report.PDF', [1, 2, 3, 4, 5])).toBe('Report-pages-1-2-3-4-5.pdf');
  });

  it('uses a general name for more than five pages', () => {
    expect(selectedFileName('report.pdf', [1, 2, 3, 4, 5, 6])).toBe('report-selected-pages.pdf');
  });

  it('names split parts', () => {
    expect(partFileName('report.pdf', 2)).toBe('report-part-2.pdf');
    expect(partFileName('.pdf', 1)).toBe('document-part-1.pdf');
  });
});

describe('cleanFileName', () => {
  const ok = (s: string) => {
    const r = cleanFileName(s);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const err = (s: string) => {
    const r = cleanFileName(s);
    return r.ok ? null : r.error;
  };

  it('adds .pdf once and keeps spaces and non-English letters', () => {
    expect(ok('My extract')).toBe('My extract.pdf');
    expect(ok('report.PDF')).toBe('report.pdf');
    expect(ok('a.pdf.pdf')).toBe('a.pdf');
    expect(ok('  नेपाली फाइल  ')).toBe('नेपाली फाइल.pdf');
    expect(ok('v1.2 final')).toBe('v1.2 final.pdf');
  });

  it('drops trailing dots and spaces and invisible characters', () => {
    expect(ok('draft. . ')).toBe('draft.pdf');
    expect(ok('a\u0007b')).toBe('ab.pdf');
  });

  it('refuses empty, reserved, too long and forbidden names', () => {
    expect(err('')).toMatch(/Type a file name/);
    expect(err('  .pdf ')).toMatch(/Type a file name/);
    expect(err('...')).toMatch(/Type a file name/);
    expect(err('con')).toMatch(/cannot be used/);
    expect(err('LPT1.pdf')).toMatch(/cannot be used/);
    expect(err('x'.repeat(201))).toMatch(/at most 200/);
    for (const bad of ['a/b', 'a\\b', 'a:b', 'what?', 'a*', '<a>', 'a|b', 'say "hi"']) {
      expect(err(bad)).toMatch(/cannot contain/);
    }
  });
});
