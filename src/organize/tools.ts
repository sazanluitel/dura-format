import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { platform, type OpenedFile } from '../platform';
import { openDocuments } from '../viewer/viewer';
import { openFromPicker } from '../ui/toolbar';
import { buildParts } from '../export/exportPdf';
import { setView } from './view';
import { revealTile, setSelection } from './grid';
import {
  formatPageRanges,
  parsePageRangeList,
  partFileName,
  splitEvery,
  type ParseResult,
} from './pageRanges';

/** The tools work on the open document; with none open, they ask for one first. */
async function ensureDocument(): Promise<boolean> {
  if (!hasDocument()) await openFromPicker();
  return hasDocument();
}

/**
 * Merge: with nothing open, the picked files open as one document in the order picked; with a document
 * open, their pages are added at the end and selected, so they can be dragged into place.
 */
async function merge(): Promise<void> {
  let files: OpenedFile[];
  try {
    files = await platform().openPdfs();
  } catch (err) {
    console.error(err);
    toast('Could not open these files');
    return;
  }
  if (!files.length) return;
  const appending = hasDocument();
  const before = new Set(S.pord);
  await openDocuments(files, { append: appending });
  if (!hasDocument()) return;
  setView('grid');
  if (!appending) return;
  const added = S.pord.filter((p) => !before.has(p));
  if (!added.length) return;
  setSelection(added);
  revealTile(added[0]!);
}

async function extract(): Promise<void> {
  if (!(await ensureDocument())) return;
  setView('grid');
  byId('pgSel').focus();
  toast('Select the pages to keep, then choose Save selected');
}

async function rearrange(): Promise<void> {
  if (!(await ensureDocument())) return;
  setView('grid');
  toast('Drag pages to put them in a new order');
}

type SplitMode = 'every' | 'ranges';

const splitMode = (): SplitMode => (byId<HTMLInputElement>('splitRanges').checked ? 'ranges' : 'every');

/** The parts the Split dialog describes, as lists of page keys in display order. */
function splitParts(): ParseResult<number[][]> {
  const count = S.pord.length;
  if (splitMode() === 'every') {
    const raw = byId<HTMLInputElement>('splitN').value.trim();
    const n = Number(raw);
    if (!/^\d{1,6}$/.test(raw) || n < 1)
      return { ok: false, error: 'Type a whole number of pages, 1 or more' };
    return { ok: true, value: splitEvery(S.pord, n) };
  }
  const r = parsePageRangeList(byId<HTMLInputElement>('splitR').value, count);
  if (!r.ok) return r;
  return { ok: true, value: r.value.map(({ from, to }) => S.pord.slice(from - 1, to)) };
}

function describeParts(parts: number[][]): string {
  const ranges = parts.map((part) => formatPageRanges(part.map((p) => S.pord.indexOf(p))));
  const shown = ranges.length > 4 ? [...ranges.slice(0, 3), '…', ranges[ranges.length - 1]] : ranges;
  const files = parts.length === 1 ? '1 file' : `${parts.length} files`;
  return `Makes ${files}: pages ${shown.join(' | ')}`;
}

function updateSplitInfo(): void {
  const r = splitParts();
  const info = byId('splitInfo');
  info.textContent = r.ok ? describeParts(r.value) : r.error;
  info.classList.toggle('err', !r.ok);
  byId<HTMLButtonElement>('splitGo').disabled = !r.ok || splitting;
}

let splitting = false;

/** Saves each part as its own file, one after another, so a failure part-way keeps the parts already saved. */
async function runSplit(parts: number[][]): Promise<void> {
  splitting = true;
  let saved = 0;
  try {
    for await (const bytes of buildParts(parts)) {
      await platform().saveCopy(bytes, partFileName(S.name, saved + 1));
      saved++;
      if (saved < parts.length) toast(`Saving part ${saved + 1} of ${parts.length}…`);
    }
    toast(
      saved === 1
        ? `Saved ${partFileName(S.name, 1)}`
        : `Saved ${saved} files: ${partFileName(S.name, 1)} to ${partFileName(S.name, saved)}`,
    );
  } catch (err) {
    console.error(err);
    const why = err instanceof Error ? err.message : String(err);
    toast(`Could not split: ${why}. ${saved} of ${parts.length} files were saved.`);
  } finally {
    splitting = false;
  }
}

async function openSplit(): Promise<void> {
  if (!(await ensureDocument())) return;
  const dlg = byId<HTMLDialogElement>('splitDlg');
  byId('splitCount').textContent =
    `This document has ${S.pord.length} page${S.pord.length === 1 ? '' : 's'}.`;
  updateSplitInfo();
  dlg.showModal();
}

function initSplitDialog(): void {
  const dlg = byId<HTMLDialogElement>('splitDlg');
  for (const id of ['splitEvery', 'splitRanges', 'splitN', 'splitR']) {
    byId(id).addEventListener('input', updateSplitInfo);
  }
  // Clicking into a field picks its option, so the user does not have to click the radio first.
  byId('splitN').addEventListener('focus', () => {
    byId<HTMLInputElement>('splitEvery').checked = true;
    updateSplitInfo();
  });
  byId('splitR').addEventListener('focus', () => {
    byId<HTMLInputElement>('splitRanges').checked = true;
    updateSplitInfo();
  });
  byId('splitCancel').onclick = () => dlg.close();
  byId('splitForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (splitting) return;
    const r = splitParts();
    if (!r.ok) {
      updateSplitInfo();
      return;
    }
    dlg.close();
    void runSplit(r.value);
  });
}

export function initTools(): void {
  byId('tMerge').onclick = () => void merge();
  byId('tSplit').onclick = () => void openSplit();
  byId('tExtract').onclick = () => void extract();
  byId('tArrange').onclick = () => void rearrange();
  initSplitDialog();
}
