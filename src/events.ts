/**
 * 'open' means a different document replaced the old one (page keys now name other pages); 'edit' covers
 * every committed change, undo and redo.
 */
export type DocumentChange = 'open' | 'edit';
type Listener = (kind: DocumentChange) => void;

const listeners = new Set<Listener>();

/** Lets other views of the document (the page grid) follow edits without the editor knowing about them. */
export function onDocumentChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function documentChanged(kind: DocumentChange): void {
  for (const fn of listeners) {
    try {
      fn(kind);
    } catch (err) {
      // One failing view must not stop the others or the edit that triggered it.
      console.error('A document change listener failed', err);
    }
  }
}
