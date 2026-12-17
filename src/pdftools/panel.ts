/** The Compress PDF dialog: strength or size limit, progress with Stop, and the before and after sizes. */
import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { platform } from '../platform';
import { openFromPicker } from '../ui/toolbar';
import { currentPdf } from '../export/exportPdf';
import { formatSize } from '../home/recent';
import { parseTarget, sizeChange } from '../imagetools/options';
import {
  compressedName,
  DEFAULT_PDF_SETTINGS,
  levelName,
  levelSettings,
  parsePdfSettings,
  type PdfCompressSettings as Settings,
} from './compressMath';
import {
  CompressCancelled,
  compressInWorker,
  stopCompress,
  type CompressJob,
  type CompressProgress,
  type CompressResult,
} from './client';

const STORE = 'df-pdfcompress';

function load(): Settings {
  try {
    return parsePdfSettings(JSON.parse(localStorage.getItem(STORE) ?? 'null'));
  } catch (err) {
    console.warn('Compress PDF settings were unreadable; using the defaults', err);
    return { ...DEFAULT_PDF_SETTINGS };
  }
}

function store(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(settings));
  } catch (err) {
    console.warn('Could not keep the Compress PDF settings', err);
  }
}

let settings: Settings = load();
/** The PDF being compressed, read when the dialog opens so edits made later are not mixed in. */
let source: { bytes: Uint8Array; name: string } | null = null;
let result: (CompressResult & { before: number; job: string }) | null = null;
let running = false;

const jobKey = (s: Settings): string => (s.mode === 'level' ? `l${s.level}` : `t${s.target}`);

function showResultArea(html: string): void {
  byId('cpResult').innerHTML = html;
}

function describeLevel(level: number): string {
  const { dpi, quality } = levelSettings(level);
  return `${levelName(level)}: images up to ${dpi} dpi, JPEG quality ${quality}`;
}

function syncForm(): void {
  const target = settings.mode === 'target';
  byId('cpModeL').classList.toggle('on', !target);
  byId('cpModeT').classList.toggle('on', target);
  byId('cpModeL').setAttribute('aria-pressed', String(!target));
  byId('cpModeT').setAttribute('aria-pressed', String(target));
  byId('cpLBox').hidden = target;
  byId('cpTBox').hidden = !target;
  byId<HTMLInputElement>('cpL').value = String(settings.level);
  byId('cpLV').textContent = levelName(settings.level);
  byId('cpLHint').textContent = describeLevel(settings.level);
  const t = byId<HTMLInputElement>('cpT');
  if (document.activeElement !== t) {
    const mb = settings.target >= 1024 * 1024;
    byId<HTMLSelectElement>('cpTU').value = mb ? 'MB' : 'KB';
    const v = settings.target / (mb ? 1024 * 1024 : 1024);
    t.value = String(Math.round(v * 100) / 100);
    t.removeAttribute('aria-invalid');
  }
  byId('cpChips')
    .querySelectorAll<HTMLElement>('button')
    .forEach((b) => b.classList.toggle('on', Number(b.dataset.kb) * 1024 === settings.target));
  const fresh = !!result && result.job === jobKey(settings);
  byId('cpGo').hidden = fresh;
  byId('cpSave').hidden = !fresh || !result || result.bytes.length >= result.before;
  byId<HTMLButtonElement>('cpGo').disabled = running;
  byId<HTMLButtonElement>('cpSave').disabled = running;
  for (const id of ['cpModeL', 'cpModeT', 'cpL', 'cpT', 'cpTU'])
    byId<HTMLInputElement>(id).disabled = running;
  byId('cpChips')
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => (b.disabled = running));
}

function change(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch };
  store();
  syncForm();
  if (!result || result.job !== jobKey(settings)) showBefore();
}

function readTarget(): void {
  const input = byId<HTMLInputElement>('cpT');
  const bytes = parseTarget(input.value, byId<HTMLSelectElement>('cpTU').value === 'MB' ? 'MB' : 'KB');
  input.setAttribute('aria-invalid', String(bytes === null));
  if (bytes !== null) change({ target: bytes });
}

function showBefore(): void {
  if (!source) return;
  showResultArea(`This PDF: <b>${formatSize(source.bytes.length)}</b>`);
}

function progressText(p: CompressProgress): string {
  const pass = p.passes > 1 ? `Pass ${p.pass} of up to ${p.passes}: ` : '';
  if (!p.total) return `${pass}Packing the file…`;
  return `${pass}image ${Math.min(p.done + 1, p.total)} of ${p.total}`;
}

function setProgress(text: string | null): void {
  byId('cpProg').hidden = text === null;
  byId('cpProgT').textContent = text ?? '';
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function showResult(r: CompressResult & { before: number }, job: CompressJob): void {
  const after = r.bytes.length;
  const smaller = after < r.before;
  const change = sizeChange(r.before, after);
  const lines = [
    `<b>${formatSize(r.before)} → ${formatSize(after)}</b> ` +
      (smaller ? `<span class="down">${change}</span>` : ''),
  ];
  const { images, candidates, replaced } = r.stats;
  if (!smaller) lines.push('<span class="warn">This PDF could not be made smaller.</span>');
  if (job.mode === 'target') {
    lines.push(
      r.fits
        ? `<small>Fits under ${formatSize(job.target)} at ${levelName(r.level)} strength (${r.level}).</small>`
        : `<span class="warn">Could not get under ${formatSize(job.target)}.</span>` +
            `<small>This is the smallest it can be made without losing the text.</small>`,
    );
  }
  if (!candidates)
    lines.push(
      images
        ? `<small>Its ${images} image${images === 1 ? '' : 's'} cannot be made smaller safely (masks, CMYK or tiny), so the size is mostly text, fonts and drawings, which are already compact.</small>`
        : '<small>It has no photos or scans; its size is text, fonts and drawings, which are already compact.</small>',
    );
  else
    lines.push(
      `<small>${replaced} of ${candidates} image${candidates === 1 ? '' : 's'} made smaller.</small>`,
    );
  showResultArea(lines.join(''));
}

async function compress(): Promise<void> {
  if (!source || running) return;
  const job: CompressJob =
    settings.mode === 'level'
      ? { mode: 'level', level: settings.level }
      : { mode: 'target', target: settings.target };
  const key = jobKey(settings);
  running = true;
  result = null;
  syncForm();
  setProgress('Reading the PDF…');
  try {
    const r = await compressInWorker(source.bytes, job, (p) => setProgress(progressText(p)));
    result = { ...r, before: source.bytes.length, job: key };
    showResult(result, job);
  } catch (err) {
    if (err instanceof CompressCancelled) showResultArea('Stopped. Nothing was saved.');
    else {
      console.error('Compress PDF failed', err);
      showResultArea(
        `<span class="warn">Could not compress: ${escapeHtml(err instanceof Error ? err.message : String(err))}</span>`,
      );
    }
  } finally {
    running = false;
    setProgress(null);
    syncForm();
  }
}

async function save(): Promise<void> {
  if (!result || !source) return;
  const name = compressedName(source.name);
  try {
    const saved = await platform().saveCopy(result.bytes, name);
    if (saved) toast(`Saved ${saved} (${formatSize(result.bytes.length)})`);
  } catch (err) {
    console.error('Could not save the compressed PDF', err);
    toast(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function openCompress(): Promise<void> {
  if (!hasDocument()) await openFromPicker();
  if (!hasDocument()) return;
  if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
  let bytes: Uint8Array;
  try {
    bytes = await currentPdf();
  } catch (err) {
    toast(`Cannot compress: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  source = { bytes, name: S.name };
  result = null;
  setProgress(null);
  syncForm();
  showBefore();
  byId<HTMLDialogElement>('cpDlg').showModal();
}

function close(): void {
  stopCompress();
  source = null;
  result = null;
  byId<HTMLDialogElement>('cpDlg').close();
}

export function initCompressPdf(): void {
  byId('tCompressPdf').onclick = () => void openCompress();
  byId('cpModeL').onclick = () => change({ mode: 'level' });
  byId('cpModeT').onclick = () => change({ mode: 'target' });
  byId('cpL').oninput = () => change({ level: Number(byId<HTMLInputElement>('cpL').value) });
  byId('cpT').oninput = readTarget;
  byId('cpTU').onchange = readTarget;
  byId('cpChips')
    .querySelectorAll<HTMLElement>('button')
    .forEach((b) => (b.onclick = () => change({ target: Number(b.dataset.kb) * 1024 })));
  byId('cpGo').onclick = () => void compress();
  byId('cpSave').onclick = () => void save();
  byId('cpStop').onclick = () => stopCompress();
  byId('cpClose').onclick = close;
  // Escape closes the dialog; the work behind it stops too.
  byId('cpDlg').addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
}
