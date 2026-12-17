import type { TextContent } from 'pdfjs-dist/types/src/display/api';
import { proxyOf } from '../document/sources';
import { onDocumentChange } from '../events';

/** Text of each page, read once: the text layer and Find both need it. Page keys change on open. */
const cache = new Map<number, Promise<TextContent>>();

export function pageText(p: number): Promise<TextContent> {
  let t = cache.get(p);
  if (!t) {
    const page = proxyOf(p);
    if (!page) return Promise.reject(new Error(`Page ${p + 1} is not part of the open document`));
    t = page.getTextContent();
    // A failed read is not kept, so a later attempt can succeed.
    t.catch(() => cache.delete(p));
    cache.set(p, t);
  }
  return t;
}

onDocumentChange((kind) => {
  if (kind === 'open') cache.clear();
});
