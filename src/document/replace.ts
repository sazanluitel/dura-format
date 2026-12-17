import { S } from '../state';
import { hasDocument } from './sources';
import { hasUnsavedChanges } from './unsaved';
import { confirmDialog } from '../ui/confirm';

/** Opening `name` replaces the open document, so ask first if that would lose changes. */
export async function confirmReplace(name: string): Promise<boolean> {
  if (!hasDocument() || !hasUnsavedChanges()) return true;
  return confirmDialog({
    title: `Open ${name}?`,
    text: `${S.name} has changes that are not saved. Opening another PDF closes it and the changes are lost.`,
    ok: 'Open',
  });
}
