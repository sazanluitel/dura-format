import { describe, expect, it } from 'vitest';
import { summarize } from '../../src/document/textCheck';

describe('summarize', () => {
  it('names a document by which pages have text', () => {
    expect(summarize([])).toEqual({ kind: 'none', withText: 0, total: 0 });
    expect(summarize([true, true])).toEqual({ kind: 'text', withText: 2, total: 2 });
    expect(summarize([false, false])).toEqual({ kind: 'image', withText: 0, total: 2 });
    expect(summarize([true, false, true])).toEqual({ kind: 'mixed', withText: 2, total: 3 });
  });

  it('is still checking while any page is unknown', () => {
    expect(summarize([true, undefined]).kind).toBe('checking');
    expect(summarize([undefined]).kind).toBe('checking');
  });
});
