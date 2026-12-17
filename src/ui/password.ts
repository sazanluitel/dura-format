import { byId } from './dom';

/**
 * Asks for the password of a protected PDF. Resolves the password, or null if the user cancels.
 * The password is only handed to pdf.js to open the file; it is never stored.
 */
export function askPassword(fileName: string, wrong: boolean): Promise<string | null> {
  const dlg = byId<HTMLDialogElement>('pwDlg');
  const input = byId<HTMLInputElement>('pwInput');
  byId('pwText').textContent = `${fileName} is protected. Enter its password to open it.`;
  byId('pwErr').hidden = !wrong;
  input.value = '';
  dlg.returnValue = '';
  // Cancel is not a submit button, so Enter in the field means Open.
  byId('pwCancel').onclick = () => dlg.close('cancel');
  return new Promise((resolve) => {
    dlg.addEventListener(
      'close',
      () => {
        const value = input.value;
        input.value = '';
        resolve(dlg.returnValue === 'ok' ? value : null);
      },
      { once: true },
    );
    if (!dlg.open) dlg.showModal();
    input.focus();
  });
}
