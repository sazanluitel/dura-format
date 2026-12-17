import type { FileOrigin, OpenedFile } from './platform';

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

type OpenedListener = (files: readonly OpenedFile[]) => void;
const openedListeners = new Set<OpenedListener>();

/** Runs after files replaced the open document (not when pages were added to it), e.g. for the recent list. */
export function onDocumentOpened(fn: OpenedListener): () => void {
  openedListeners.add(fn);
  return () => openedListeners.delete(fn);
}

export function documentOpened(files: readonly OpenedFile[]): void {
  for (const fn of openedListeners) {
    try {
      fn(files);
    } catch (err) {
      console.error('A document opened listener failed', err);
    }
  }
}

/** An image the user opened (not one browsed to in the viewer), for the recent list. */
export interface ImageOpened {
  file: { name: string; size?: number; origin?: FileOrigin };
  width: number;
  height: number;
  thumb?: Blob;
}

type ImageListener = (img: ImageOpened) => void;
const imageListeners = new Set<ImageListener>();

export function onImageOpened(fn: ImageListener): () => void {
  imageListeners.add(fn);
  return () => imageListeners.delete(fn);
}

export function imageOpened(img: ImageOpened): void {
  for (const fn of imageListeners) {
    try {
      fn(img);
    } catch (err) {
      console.error('An image opened listener failed', err);
    }
  }
}
