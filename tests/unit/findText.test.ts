import { describe, expect, it } from 'vitest';
import { findAll, indexItems, matchSegments, normalizeQuery, normalizeText } from '../../src/viewer/findText';

describe('search text', () => {
  it('ignores case and treats any white space as a space, keeping the length', () => {
    expect(normalizeText('Alpha\tBETA x')).toBe('alpha beta x');
    expect(normalizeText('İx')).toHaveLength(2);
  });
  it('trims the query and collapses its spaces', () => {
    expect(normalizeQuery('  Hello   World ')).toBe('hello world');
  });
  it('keeps Nepali text as it is', () => {
    expect(normalizeQuery('नमस्ते')).toBe('नमस्ते');
  });
  it('joins items, with a space for a line break', () => {
    const idx = indexItems([{ str: 'End of', hasEOL: true }, { str: 'Line' }, { str: ' two' }]);
    expect(idx.text).toBe('end of line two');
    expect(idx.starts).toEqual([0, 7, 11]);
    expect(idx.lens).toEqual([6, 4, 4]);
  });
});

describe('matches', () => {
  it('finds every match, left to right, without overlaps', () => {
    expect(findAll('alpha alpha', 'alpha')).toEqual([
      [0, 5],
      [6, 11],
    ]);
    expect(findAll('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(findAll('abc', '')).toEqual([]);
    expect(findAll('abc', 'x')).toEqual([]);
  });
  it('splits a match that crosses items into parts of each item', () => {
    const idx = indexItems([{ str: 'End of', hasEOL: true }, { str: 'Line' }]);
    const [m] = findAll(idx.text, 'of line');
    expect(matchSegments(idx, ...m!)).toEqual([
      { item: 0, from: 4, to: 6 },
      { item: 1, from: 0, to: 4 },
    ]);
  });
});
