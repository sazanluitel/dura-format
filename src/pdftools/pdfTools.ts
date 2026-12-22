/** Tools panel: Protect, Unlock, Page numbers, Watermark, PDF to text, PDF to JPG or PNG. */
import { FONTS, S } from '../state';
import { byId, toast } from '../ui/dom';
import { hasDocument, sourceList } from '../document/sources';
import { platform } from '../platform';
import { openFromPicker, runSave, targetPages } from '../ui/toolbar';
import { currentPdf } from '../export/exportPdf';
import { openDocuments } from '../viewer/viewer';
import { markUnsaved } from '../document/unsaved';
import { savePagesAsText } from '../convert/pdfToOffice';
import { savePagesAsImages, type ImageFormat } from '../convert/pagesToImages';
import { encryptPdf } from './qpdf';
import { isWeakPassword, passwordProblem, suffixedPdfName } from './qpdfArgs';
import { addPageNumbers, addWatermark } from './stamp';
import {
  lastNumber,
  NUMBER_FORMATS,
  numberText,
  parseNumberSettings,
  parseWatermarkSettings,
  WATERMARK_COLORS,
  watermarkBox,
  type NumberSettings,
  type WatermarkSettings,
} from './stampMath';

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function ensureDocument(): Promise<boolean> {
  if (!hasDocument()) await openFromPicker();
  if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
  return hasDocument();
}

function stored<T>(key: string, parse: (raw: unknown) => T): T {
  try {
    return parse(JSON.parse(localStorage.getItem(key) ?? 'null'));
  } catch (err) {
    console.warn(`Settings ${key} were unreadable; using the defaults`, err);
    return parse(null);
  }
}

function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`Could not keep the settings ${key}`, err);
  }
}

/** Replaces the open document with a changed copy, shown at once; it is unsaved until the user saves. */
async function showResult(bytes: Uint8Array, suffix: string, message: string): Promise<void> {
  const name = suffixedPdfName(S.name, suffix);
  await openDocuments([{ name, bytes, created: true }]);
  if (S.name !== name) return;
  markUnsaved();
  toast(message);
}

let busy = false;

/** Runs one tool at a time, with its button showing that it works. */
async function working(button: HTMLButtonElement, label: string, task: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  const was = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await task();
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = was;
  }
}

function initProtect(): void {
  const dlg = byId<HTMLDialogElement>('prDlg');
  const pw = byId<HTMLInputElement>('prPw');
  const pw2 = byId<HTMLInputElement>('prPw2');
  const info = byId('prInfo');
  const check = (final: boolean): string | null => {
    const problem = passwordProblem(pw.value, pw2.value);
    const shown = final || (pw2.value && problem !== 'Type a password') ? problem : null;
    info.textContent =
      shown ?? (pw.value && isWeakPassword(pw.value) ? 'Short passwords are easy to guess.' : '');
    info.classList.toggle('err', !!shown);
    return problem;
  };
  pw.oninput = pw2.oninput = () => check(false);
  byId<HTMLInputElement>('prShow').onchange = (e) => {
    const type = (e.target as HTMLInputElement).checked ? 'text' : 'password';
    pw.type = pw2.type = type;
  };
  const close = () => {
    // The password is not kept anywhere once the dialog closes.
    pw.value = pw2.value = '';
    dlg.close();
  };
  byId('prCancel').onclick = close;
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  byId('prForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (check(true)) return;
    const password = pw.value;
    void working(byId<HTMLButtonElement>('prGo'), 'Encrypting…', async () => {
      try {
        const bytes = await encryptPdf(await currentPdf(), password);
        const saved = await platform().saveCopy(bytes, suffixedPdfName(S.name, 'protected'));
        if (!saved) return;
        close();
        toast(`Saved ${saved}. It needs the password to open.`);
      } catch (err) {
        console.error('Protect PDF failed', err);
        info.textContent = `Could not protect: ${errorText(err)}`;
        info.classList.add('err');
      }
    });
  });
  byId('tProtect').onclick = async () => {
    if (!(await ensureDocument())) return;
    pw.value = pw2.value = '';
    byId<HTMLInputElement>('prShow').checked = false;
    pw.type = pw2.type = 'password';
    info.textContent = '';
    info.classList.remove('err');
    dlg.showModal();
    pw.focus();
  };
}

/** Opening a protected PDF asks for its password and removes it; saving then writes a copy without it. */
async function unlock(): Promise<void> {
  if (!(await ensureDocument())) return;
  const sources = sourceList();
  if (sources.some((s) => s.locked)) {
    toast('The protection of this PDF could not be removed. Save as JPG or PNG still works.');
    return;
  }
  if (!sources.some((s) => s.protection)) {
    toast('This PDF has no password or restrictions to remove.');
    return;
  }
  await runSave(async () => {
    const saved = await platform().saveCopy(await currentPdf(), suffixedPdfName(S.name, 'unlocked'));
    if (saved) toast(`Saved ${saved} without the password`);
  });
}

function initNumbers(): void {
  const KEY = 'df-pagenumbers';
  let s = stored(KEY, parseNumberSettings);
  const dlg = byId<HTMLDialogElement>('numDlg');
  const start = byId<HTMLInputElement>('numStart');
  const sync = () => {
    byId<HTMLSelectElement>('numFormat').value = s.format;
    byId<HTMLSelectElement>('numPos').value = `${s.vertical}-${s.horizontal}`;
    byId<HTMLSelectElement>('numSize').value = String(s.size);
    if (document.activeElement !== start) start.value = String(s.start);
    byId<HTMLInputElement>('numSkip').checked = s.skipFirst;
    const pages = S.pord.length;
    const first = numberText(s.format, s.start, lastNumber(pages, s));
    byId('numInfo').textContent = `${s.skipFirst ? 'Page 2' : 'The first page'} shows "${first}".`;
  };
  const change = (patch: Partial<NumberSettings>) => {
    s = parseNumberSettings({ ...s, ...patch });
    store(KEY, s);
    sync();
  };
  byId('numFormat').onchange = (e) =>
    change({ format: (e.target as HTMLSelectElement).value as NumberSettings['format'] });
  byId('numPos').onchange = (e) => {
    const [vertical, horizontal] = (e.target as HTMLSelectElement).value.split('-');
    change({ vertical, horizontal } as Partial<NumberSettings>);
  };
  byId('numSize').onchange = (e) => change({ size: Number((e.target as HTMLSelectElement).value) });
  start.oninput = () => {
    const ok = /^\d{1,5}$/.test(start.value.trim());
    start.setAttribute('aria-invalid', String(!ok));
    if (ok) change({ start: Number(start.value) });
  };
  byId('numSkip').onchange = (e) => change({ skipFirst: (e.target as HTMLInputElement).checked });
  byId('numCancel').onclick = () => dlg.close();
  byId('numForm').addEventListener('submit', (e) => {
    e.preventDefault();
    void working(byId<HTMLButtonElement>('numGo'), 'Adding…', async () => {
      try {
        const bytes = await addPageNumbers(await currentPdf(), s);
        dlg.close();
        await showResult(bytes, 'numbered', 'Page numbers added. Save to keep them.');
      } catch (err) {
        console.error('Page numbers failed', err);
        toast(`Could not add page numbers: ${errorText(err)}`);
      }
    });
  });
  byId('tNumbers').onclick = async () => {
    if (!(await ensureDocument())) return;
    sync();
    dlg.showModal();
  };
  // Keeps the labels of the style list in one place with the code that writes the numbers.
  for (const o of byId<HTMLSelectElement>('numFormat').options)
    o.textContent = NUMBER_FORMATS[o.value as NumberSettings['format']] ?? o.textContent;
}

function initWatermark(): void {
  const KEY = 'df-watermark';
  let s = stored(KEY, parseWatermarkSettings);
  const dlg = byId<HTMLDialogElement>('wmDlg');
  const text = byId<HTMLInputElement>('wmText');
  const preview = () => {
    const box = byId('wmPrev');
    const span = byId('wmPrevT');
    const W = box.clientWidth || 132;
    const H = box.clientHeight || 187;
    span.textContent = s.text;
    span.style.fontFamily = FONTS.sans;
    span.style.color = WATERMARK_COLORS[s.color];
    span.style.opacity = String(s.opacity / 100);
    span.style.fontSize = '20px';
    const ratio = span.offsetWidth / Math.max(1, span.offsetHeight);
    const { h, angle } = watermarkBox(W, H, ratio, s);
    span.style.fontSize = `${(20 * h) / Math.max(1, span.offsetHeight)}px`;
    span.style.transform = `translate(-50%, -50%) rotate(${-angle}deg)`;
  };
  const sync = () => {
    if (document.activeElement !== text) text.value = s.text;
    for (const b of byId('wmDlg').querySelectorAll<HTMLButtonElement>('[data-c]')) {
      b.classList.toggle('on', b.dataset.c === s.color);
      b.setAttribute('aria-pressed', String(b.dataset.c === s.color));
    }
    byId<HTMLInputElement>('wmOpacity').value = String(s.opacity);
    byId<HTMLInputElement>('wmScale').value = String(s.scale);
    byId<HTMLInputElement>('wmDiag').checked = s.diagonal;
    preview();
  };
  const change = (patch: Partial<WatermarkSettings>) => {
    s = parseWatermarkSettings({ ...s, ...patch });
    store(KEY, s);
    sync();
  };
  text.oninput = () => {
    if (text.value.trim()) change({ text: text.value });
  };
  for (const b of byId('wmDlg').querySelectorAll<HTMLButtonElement>('[data-c]'))
    b.onclick = () => change({ color: b.dataset.c as WatermarkSettings['color'] });
  byId('wmOpacity').oninput = (e) => change({ opacity: Number((e.target as HTMLInputElement).value) });
  byId('wmScale').oninput = (e) => change({ scale: Number((e.target as HTMLInputElement).value) });
  byId('wmDiag').onchange = (e) => change({ diagonal: (e.target as HTMLInputElement).checked });
  byId('wmCancel').onclick = () => dlg.close();
  byId('wmForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!text.value.trim()) {
      text.focus();
      return;
    }
    void working(byId<HTMLButtonElement>('wmGo'), 'Adding…', async () => {
      try {
        const bytes = await addWatermark(await currentPdf(), s);
        dlg.close();
        await showResult(bytes, 'watermarked', 'Watermark added. Save to keep it.');
      } catch (err) {
        console.error('Watermark failed', err);
        toast(`Could not add the watermark: ${errorText(err)}`);
      }
    });
  });
  byId('tWatermark').onclick = async () => {
    if (!(await ensureDocument())) return;
    text.value = s.text;
    dlg.showModal();
    // The preview needs the dialog laid out to measure its page.
    sync();
  };
}

function initToImages(): void {
  const dlg = byId<HTMLDialogElement>('toImgDlg');
  byId('toImgCancel').onclick = () => dlg.close();
  byId('toImgForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = dlg.querySelector<HTMLInputElement>('input[name="toImgF"]:checked')?.value as ImageFormat;
    dlg.close();
    const pages = targetPages();
    void runSave(() => savePagesAsImages(pages, f === 'png' ? 'png' : 'jpg'));
  });
  byId('tToImages').onclick = async () => {
    if (!(await ensureDocument())) return;
    const n = targetPages().length;
    byId('toImgInfo').textContent =
      n === 1 ? 'The page is saved as a picture.' : `Each of the ${n} pages is saved as its own picture.`;
    dlg.showModal();
  };
}

export function initPdfTools(): void {
  initProtect();
  initNumbers();
  initWatermark();
  initToImages();
  byId('tUnlock').onclick = () => void unlock();
  byId('tText').onclick = async () => {
    if (!(await ensureDocument())) return;
    const pages = targetPages();
    toast('Reading the text…');
    await runSave(() => savePagesAsText(pages));
  };
}
