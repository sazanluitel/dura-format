import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

/** One opened PDF file. Its bytes are kept unchanged so saving can always start from the original. */
export interface Source {
  id: number;
  name: string;
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
  /** One per page of this file, in file order. */
  proxies: PDFPageProxy[];
  /**
   * The file was encrypted: 'password' needed one to open, 'owner' only restricted printing or editing.
   * `bytes` then hold the decrypted copy (qpdf), so saving works and writes a copy without the password.
   */
  protection?: 'password' | 'owner';
  /** Still encrypted (decrypting failed): pdf-lib cannot read it, so it cannot be saved as a PDF. */
  locked?: boolean;
}

export interface PageRef {
  source: Source;
  /** Zero-based page index inside the source file. */
  index: number;
}

/**
 * A page key `p` (used by items, strokes, page order and rotation) names one page of one source file.
 * Keys are handed out in order and never reused while a document is open, so undoing a merge only needs
 * to restore the page order: the merged pages stay registered, just not displayed.
 */
let sources: Source[] = [];
let refs: PageRef[] = [];
let madeInApp = false;

/** The open document was made in the app rather than opened from a saved file, so it is saved, not saved as. */
export const isMadeInApp = (): boolean => madeInApp;
export function setMadeInApp(made: boolean): void {
  madeInApp = made;
}

/** Registers an opened file and returns the page keys of its pages, in file order. */
export function addSource(src: Omit<Source, 'id'>): number[] {
  if (src.proxies.length === 0) throw new Error(`${src.name || 'This PDF'} has no pages`);
  const source: Source = { ...src, id: sources.length };
  sources.push(source);
  const first = refs.length;
  source.proxies.forEach((_, index) => refs.push({ source, index }));
  return Array.from({ length: source.proxies.length }, (_, k) => first + k);
}

export const pageRef = (p: number): PageRef | undefined => refs[p];

export function proxyOf(p: number): PDFPageProxy | undefined {
  const ref = refs[p];
  return ref?.source.proxies[ref.index];
}

/** The page key of page `index` (zero-based) of `source`, or undefined if it has no such page. */
export function keyOf(source: Source, index: number): number | undefined {
  const k = refs.findIndex((r) => r.source === source && r.index === index);
  return k < 0 ? undefined : k;
}

export const sourceList = (): readonly Source[] => sources;

export const hasDocument = (): boolean => sources.length > 0;

/** Forgets every source and returns them, so the caller can close them once the replacement is shown. */
export function clearSources(): Source[] {
  const old = sources;
  sources = [];
  refs = [];
  return old;
}
