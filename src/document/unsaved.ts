import { S } from '../state';
import { onDocumentChange } from '../events';
import { hasDocument } from './sources';

/**
 * Whether the open document has changes that were not saved as a whole document, so opening another PDF
 * from outside (the OS, an app update) can ask first instead of silently dropping the work.
 */
let clean: string | null = null;

const snapshot = (): string => JSON.stringify([S.items, S.strokes, S.pord, S.prot]);

/** Call after the whole document was saved. */
export function markSaved(): void {
  clean = snapshot();
}

/** For a document made in the app (page numbers, watermark) that exists nowhere on disk yet. */
export function markUnsaved(): void {
  clean = '';
}

export function hasUnsavedChanges(): boolean {
  return hasDocument() && clean !== null && snapshot() !== clean;
}

export function initUnsavedTracking(): void {
  onDocumentChange((kind) => {
    if (kind === 'open') markSaved();
  });
}
