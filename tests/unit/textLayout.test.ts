import { describe, expect, it } from 'vitest';
import {
  cellValue,
  columnRanges,
  groupLines,
  multiply,
  paragraphs,
  tableRows,
  toGlyph,
  type Glyph,
} from '../../src/convert/textLayout';

/** A glyph run whose width is 0.5 pt per character at size 1 (about Helvetica's average). */
const g = (str: string, x: number, y: number, size = 10): Glyph => ({
  str,
  x,
  y,
  w: str.length * size * 0.5,
  size,
});

describe('toGlyph', () => {
  it('maps PDF space (y up) to the shown page (y down)', () => {
    // Viewport of a 600 pt tall page at scale 1, no rotation: flips y.
    const vp = [1, 0, 0, -1, 0, 600];
    const out = toGlyph({ str: 'Hi', transform: [12, 0, 0, 12, 50, 500], width: 14 }, vp);
    expect(out).toEqual({ str: 'Hi', x: 50, y: 100, w: 14, size: 12 });
  });

  it('skips blank text and drops control characters', () => {
    const vp = [1, 0, 0, -1, 0, 600];
    expect(toGlyph({ str: '  ', transform: [10, 0, 0, 10, 0, 0], width: 5 }, vp)).toBeNull();
    expect(toGlyph({ str: 'a\u0001b', transform: [10, 0, 0, 10, 0, 0], width: 5 }, vp)?.str).toBe('ab');
  });

  it('multiplies matrices in PDF order', () => {
    expect(multiply([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 5, 7])).toEqual([2, 0, 0, 2, 10, 14]);
  });
});

describe('groupLines', () => {
  it('puts pieces on the same baseline into one line, in reading order', () => {
    const lines = groupLines([g('world', 40, 101), g('Hello', 10, 100), g('Next', 10, 120)]);
    expect(lines.map((l) => l.segments.map((s) => s.text))).toEqual([['Hello world'], ['Next']]);
  });

  it('splits a line into cells at wide gaps', () => {
    const [line] = groupLines([g('Item', 10, 100), g('Qty', 200, 100), g('Price', 300, 100)]);
    expect(line!.segments.map((s) => s.text)).toEqual(['Item', 'Qty', 'Price']);
  });

  it('adds a space only where the PDF left a gap', () => {
    const [line] = groupLines([g('ab', 10, 100), g('cd', 20, 100), g('ef', 32, 100)]);
    expect(line!.segments[0]!.text).toBe('abcd ef');
  });
});

describe('paragraphs', () => {
  it('joins wrapped lines and starts a new paragraph after a short line or a tall gap', () => {
    const lines = groupLines([
      g('The first paragraph runs across', 10, 100),
      g('two full lines of the same width.', 10, 112),
      g('Short end.', 10, 124),
      g('A second paragraph far below.', 10, 160),
    ]);
    const paras = paragraphs(lines);
    expect(paras.map((p) => p.text)).toEqual([
      'The first paragraph runs across two full lines of the same width. Short end.',
      'A second paragraph far below.',
    ]);
    expect(paras[1]!.spaceBefore).toBeGreaterThan(0);
  });

  it('keeps table rows as their own paragraphs with tab stops', () => {
    const paras = paragraphs(groupLines([g('Name', 10, 100), g('Total', 200, 100)]));
    expect(paras).toHaveLength(1);
    expect(paras[0]!.text).toBe('Name\tTotal');
    expect(paras[0]!.tabs).toEqual([200]);
  });

  it('keeps a word split by a hyphen together', () => {
    const lines = groupLines([g('A long docu-', 10, 100), g('ment ends here', 10, 112)]);
    expect(paragraphs(lines)[0]!.text).toBe('A long docu-ment ends here');
  });

  it('starts a new paragraph at a bullet', () => {
    const lines = groupLines([g('- first item in a list here', 10, 100), g('- second item', 10, 112)]);
    expect(paragraphs(lines)).toHaveLength(2);
  });
});

describe('table layout', () => {
  const rows = groupLines([
    g('Invoice', 10, 80, 16),
    g('Item', 10, 100),
    g('Qty', 200, 100),
    g('Amount', 300, 100),
    g('Pens', 10, 112),
    g('12', 205, 112),
    g('1,250.00', 300, 112),
    g('Paper', 10, 124),
    g('3', 210, 124),
    g('(40.50)', 300, 124),
  ]);

  it('finds the columns from the multi-column lines', () => {
    expect(columnRanges(rows)).toHaveLength(3);
  });

  it('puts each piece of text in its column and turns amounts into numbers', () => {
    expect(tableRows(rows)).toEqual([
      ['Invoice'],
      ['Item', 'Qty', 'Amount'],
      ['Pens', 12, 1250],
      ['Paper', 3, -40.5],
    ]);
  });

  it('leaves a blank row between blocks of text far apart', () => {
    const out = tableRows(groupLines([g('Top', 10, 100), g('Bottom', 10, 200)]));
    expect(out).toEqual([['Top'], [], ['Bottom']]);
  });
});

describe('cellValue', () => {
  it.each([
    ['1,234.50', 1234.5],
    ['1,23,456', 123456],
    ['-12', -12],
    ['+7.25', 7.25],
    ['(250.00)', -250],
    ['0', 0],
    ['-0', 0],
    ['0.75', 0.75],
  ])('reads %s as a number', (text, n) => {
    expect(cellValue(text)).toBe(n);
  });

  it.each(['007', '9841234567890123', '2026-12-10', '12/10/2026', '15%', 'Rs. 100', '1,2345', ''])(
    'keeps %s as text',
    (text) => {
      expect(cellValue(text)).toBe(text);
    },
  );
});
