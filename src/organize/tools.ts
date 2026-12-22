import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { platform, sinkFor, type OpenedFile } from '../platform';
import { openDocuments } from '../viewer/viewer';
import { openFromPicker, runSave, targetPages } from '../ui/toolbar';
import { onDocumentChange } from '../events';
import { savePagesAsExcel, savePagesAsWord } from '../convert/pdfToOffice';
import { initTextCheck } from '../document/textCheck';
import { buildParts } from '../export/exportPdf';
import { imagesToPdf } from '../convert/imagesToPdf';
import { pdfNameForImage } from '../convert/imageMath';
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
 * Opens files as one document when nothing is open; otherwise adds their pages at the end and selects them,
 * so they can be dragged into place. Either way the Multi page view shows the result.
 */
async function openOrAppend(files: OpenedFile[]): Promise<void> {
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

async function pick(open: () => Promise<OpenedFile[]>): Promise<OpenedFile[]> {
  try {
    return await open();
  } catch (err) {
    console.error(err);
    toast('Could not open these files');
    return [];
  }
}

async function merge(): Promise<void> {
  const files = await pick(() => platform().openPdfs());
  if (files.length) await openOrAppend(files);
}

/** Images to PDF: one page per image, then the same as Merge (sign, rearrange, save as usual). */
async function imagesToPdfTool(): Promise<void> {
  const images = await pick(() => platform().openImages());
  if (!images.length) return;
  toast(images.length === 1 ? 'Making a PDF…' : `Making a PDF of ${images.length} images…`);
  let bytes: Uint8Array;
  try {
    bytes = await imagesToPdf(images);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Could not make a PDF of these images');
    return;
  }
  await openOrAppend([{ name: pdfNameForImage(images[0]!.name), bytes, created: true }]);
}

async function rearrange(): Promise<void> {
  if (!(await ensureDocument())) return;
  setView('grid');
  toast('Drag pages to put them in a new order');
}

/** Word and Excel get the text of the shown pages, or of the selected ones in Multi page view. */
async function convert(to: 'word' | 'excel'): Promise<void> {
  if (!(await ensureDocument())) return;
  if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
  const pages = targetPages();
  toast(to === 'word' ? 'Making a Word document…' : 'Making an Excel workbook…');
  await runSave(() => (to === 'word' ? savePagesAsWord(pages) : savePagesAsExcel(pages)));
}

/** Split and Rearrange need at least two pages; with nothing open they stay on, to ask for a PDF. */
function updateToolButtons(): void {
  const single = hasDocument() && S.pord.length < 2;
  for (const id of ['tSplit', 'tArrange']) {
    const b = byId<HTMLButtonElement>(id);
    b.disabled = single;
    b.dataset.tip ??= b.title;
    b.title = single ? 'Needs a PDF with at least 2 pages' : b.dataset.tip;
  }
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
    const sink = await sinkFor(parts.length);
    if (!sink) return;
    for await (const bytes of buildParts(parts)) {
      if (!(await sink.write(bytes, partFileName(S.name, saved + 1)))) return;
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
  byId('tImages').onclick = () => void imagesToPdfTool();
  byId('tSplit').onclick = () => void openSplit();
  byId('tArrange').onclick = () => void rearrange();
  byId('tWord').onclick = () => void convert('word');
  byId('tExcel').onclick = () => void convert('excel');
  onDocumentChange(updateToolButtons);
  initTextCheck(targetPages);
  updateToolButtons();
  initSplitDialog();
}
