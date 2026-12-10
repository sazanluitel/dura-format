import { byId } from './dom';

export interface ConfirmOptions {
  title: string;
  text: string;
  ok: string;
}

let pending: ((ok: boolean) => void) | null = null;

/** A small modal question; resolves true only when the user presses the OK button. */
export function confirmDialog(o: ConfirmOptions): Promise<boolean> {
  const dlg = byId<HTMLDialogElement>('confirmDlg');
  // A second question replaces the first, which counts as cancelled.
  pending?.(false);
  byId('cfTitle').textContent = o.title;
  byId('cfText').textContent = o.text;
  byId('cfOk').textContent = o.ok;
  dlg.returnValue = '';
  return new Promise((resolve) => {
    pending = resolve;
    dlg.addEventListener(
      'close',
      () => {
        if (pending === resolve) pending = null;
        resolve(dlg.returnValue === 'ok');
      },
      { once: true },
    );
    if (!dlg.open) dlg.showModal();
    byId('cfCancel').focus();
  });
}
