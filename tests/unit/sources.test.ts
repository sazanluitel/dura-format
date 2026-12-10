import { afterEach, describe, expect, it } from 'vitest';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import {
  addSource,
  clearSources,
  hasDocument,
  pageRef,
  proxyOf,
  sourceList,
} from '../../src/document/sources';

// The registry never calls into pdf.js, so tagged stand-ins are enough to check the mapping.
const fakeFile = (name: string, pages: number) => ({
  name,
  bytes: new Uint8Array([pages]),
  pdf: { numPages: pages } as unknown as PDFDocumentProxy,
  proxies: Array.from({ length: pages }, (_, i) => ({ tag: `${name}#${i}` }) as unknown as PDFPageProxy),
});
const tag = (p: number) => (proxyOf(p) as unknown as { tag: string } | undefined)?.tag;

afterEach(() => {
  clearSources();
});

describe('page sources', () => {
  it('gives the pages of one file keys 0..n-1', () => {
    expect(addSource(fakeFile('a.pdf', 3))).toEqual([0, 1, 2]);
    expect(tag(2)).toBe('a.pdf#2');
    expect(pageRef(1)).toMatchObject({ index: 1, source: { name: 'a.pdf', id: 0 } });
    expect(hasDocument()).toBe(true);
  });

  it('continues the keys for a second file and maps them to that file', () => {
    addSource(fakeFile('a.pdf', 2));
    expect(addSource(fakeFile('b.pdf', 3))).toEqual([2, 3, 4]);
    expect(tag(1)).toBe('a.pdf#1');
    expect(tag(2)).toBe('b.pdf#0');
    expect(tag(4)).toBe('b.pdf#2');
    expect(pageRef(3)?.source.id).toBe(1);
    expect(sourceList().map((s) => s.name)).toEqual(['a.pdf', 'b.pdf']);
  });

  it('returns nothing for unknown keys', () => {
    addSource(fakeFile('a.pdf', 1));
    expect(proxyOf(1)).toBeUndefined();
    expect(proxyOf(-1)).toBeUndefined();
    expect(pageRef(5)).toBeUndefined();
  });

  it('refuses a file without pages and leaves the registry unchanged', () => {
    addSource(fakeFile('a.pdf', 1));
    expect(() => addSource(fakeFile('empty.pdf', 0))).toThrow(/no pages/);
    expect(sourceList()).toHaveLength(1);
    expect(addSource(fakeFile('b.pdf', 1))).toEqual([1]);
  });

  it('starts again from key 0 after clearing, and hands back the old files for closing', () => {
    addSource(fakeFile('a.pdf', 2));
    const old = clearSources();
    expect(old.map((s) => s.name)).toEqual(['a.pdf']);
    expect(hasDocument()).toBe(false);
    expect(proxyOf(0)).toBeUndefined();
    expect(addSource(fakeFile('b.pdf', 1))).toEqual([0]);
    expect(tag(0)).toBe('b.pdf#0');
  });
});
