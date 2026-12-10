import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { platform } from '../platform';
import { buildPdf } from '../export/exportPdf';
import { runSave } from '../ui/toolbar';
import { selectedPages } from './grid';
import { cleanFileName, selectedFileName } from './pageRanges';

/** Pages the open dialog will save; fixed when it opens (the dialog is modal, so they cannot change). */
let pending: number[] = [];

const nameField = () => byId<HTMLInputElement>('ssName');

function validate(): ReturnType<typeof cleanFileName> {
  const r = cleanFileName(nameField().value);
  const info = byId('ssInfo');
  // Only problems are shown; a valid name needs no comment.
  info.textContent = r.ok ? '' : r.error;
  info.classList.toggle('err', !r.ok);
  byId<HTMLButtonElement>('ssGo').disabled = !r.ok;
  return r;
}

/** Asks for a file name, then saves the selected pages (in their current order) as a new PDF. */
export function openSaveSelected(
  pages: number[] = selectedPages(),
  title = 'Save selected as new file',
): void {
  if (!pages.length) return;
  pending = pages;
  byId('ssTitle').textContent = title;
  const positions = pages.map((p) => S.pord.indexOf(p));
  nameField().value = selectedFileName(
    S.name,
    positions.map((i) => i + 1),
  ).replace(/\.pdf$/i, '');
  validate();
  byId<HTMLDialogElement>('saveSelDlg').showModal();
  nameField().select();
}

export function initSaveSelected(): void {
  const dlg = byId<HTMLDialogElement>('saveSelDlg');
  nameField().addEventListener('input', validate);
  byId('ssCancel').onclick = () => dlg.close();
  byId('ssForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = validate();
    if (!r.ok || !pending.length) return;
    const pages = pending;
    const name = r.value;
    dlg.close();
    void runSave(async () => {
      const saved = await platform().saveCopy(await buildPdf(pages), name);
      if (saved) toast(`Saved ${pages.length === 1 ? '1 page' : `${pages.length} pages`} as ${saved}`);
    });
  });
}
