import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { platform } from '../platform';
import { buildPdf } from '../export/exportPdf';
import { runSave } from '../ui/toolbar';
import { selectedPages } from './grid';
import { cleanFileName, formatPageRanges, selectedFileName } from './pageRanges';

/** Pages the open dialog will save; fixed when it opens (the dialog is modal, so they cannot change). */
let pending: number[] = [];

const nameField = () => byId<HTMLInputElement>('ssName');

function validate(): ReturnType<typeof cleanFileName> {
  const r = cleanFileName(nameField().value);
  const info = byId('ssInfo');
  info.textContent = r.ok ? `Saves as ${r.value}` : r.error;
  info.classList.toggle('err', !r.ok);
  byId<HTMLButtonElement>('ssGo').disabled = !r.ok;
  return r;
}

/** Asks for a file name, then saves the selected pages (in their current order) as a new PDF. */
export function openSaveSelected(): void {
  const pages = selectedPages();
  if (!pages.length) return;
  pending = pages;
  const positions = pages.map((p) => S.pord.indexOf(p));
  const n = pages.length;
  byId('ssPages').textContent =
    `${n === 1 ? 'Page' : 'Pages'} ${formatPageRanges(positions)} (${n} of ${S.pord.length}).`;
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
      await platform().saveCopy(await buildPdf(pages), name);
      toast(`Saved ${pages.length === 1 ? '1 page' : `${pages.length} pages`} as ${name}`);
    });
  });
}
