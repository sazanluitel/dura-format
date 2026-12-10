import { S } from '../state';
import { byId } from '../ui/dom';
import { onDocumentChange } from '../events';
import { hasDocument, proxyOf } from './sources';

/**
 * Finds out which pages hold real text (and so can go to Word or Excel) and which are only pictures,
 * such as scans. Runs in the background after a PDF opens; one page at a time so a long document does not
 * hold up drawing the pages.
 */

export type TextKind = 'none' | 'checking' | 'text' | 'image' | 'mixed';

export interface TextSummary {
  kind: TextKind;
  withText: number;
  total: number;
}

/** `flags[i]` is whether page i has text, or undefined while it has not been checked yet. */
export function summarize(flags: readonly (boolean | undefined)[]): TextSummary {
  const total = flags.length;
  if (!total) return { kind: 'none', withText: 0, total };
  const withText = flags.filter((f) => f === true).length;
  if (flags.some((f) => f === undefined)) return { kind: 'checking', withText, total };
  const kind = withText === total ? 'text' : withText === 0 ? 'image' : 'mixed';
  return { kind, withText, total };
}

/** Wait this long before showing the checking placeholders, so a quick check does not flicker. */
const SLOW_MS = 300;

/** Page key -> has text. Page keys are reused when another document opens, so this is cleared then. */
const known = new Map<number, boolean>();
let generation = 0;
let running = false;
let slow = false;
let targets: () => readonly number[] = () => S.pord;

async function pageHasText(p: number): Promise<boolean> {
  const page = proxyOf(p);
  if (!page) return false;
  try {
    const content = await page.getTextContent();
    return content.items.some((it) => 'str' in it && it.str.trim() !== '');
  } catch (err) {
    // Unknown is treated as text: converting then reports the real problem instead of hiding the tools.
    console.warn(`Could not read the text of page ${p + 1}`, err);
    return true;
  }
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  const gen = generation;
  const timer = setTimeout(() => {
    slow = true;
    updateTextStatus();
  }, SLOW_MS);
  let checked = 0;
  try {
    for (;;) {
      const p = S.pord.find((k) => !known.has(k));
      if (p === undefined || gen !== generation) break;
      const has = await pageHasText(p);
      if (gen !== generation) break;
      known.set(p, has);
      if (++checked % 25 === 0) updateTextStatus();
    }
  } finally {
    clearTimeout(timer);
    running = false;
    slow = false;
    if (gen !== generation) void run();
    updateTextStatus();
  }
}

export function textSummary(pages: readonly number[] = S.pord): TextSummary {
  return summarize(pages.map((p) => known.get(p)));
}

const LABEL: Partial<Record<TextKind, [string, string]>> = {
  text: ['Text PDF', 'Every page has text, so it can be saved as Word or Excel'],
  image: ['Scanned PDF', 'No page has text (scans or pictures): Word and Excel are not available'],
};

const CONVERT_TIP: Record<string, string> = {
  tWord: 'Save the text of this PDF as an editable Word document (.docx)',
  tExcel: 'Save the text and tables of this PDF as an Excel workbook (.xlsx), one sheet per page',
};

/** Updates the bottom-bar label and the Word/Excel buttons for the current pages and selection. */
export function updateTextStatus(): void {
  const label = byId('docKind');
  const doc = textSummary();
  const busy = doc.kind === 'checking';
  label.hidden = !hasDocument() || (busy && !slow);
  label.classList.toggle('checking', busy);
  if (busy) {
    label.textContent = '';
    label.title = 'Checking which pages have text…';
    label.setAttribute('aria-label', 'Checking which pages have text');
  } else {
    const [text, tip] = LABEL[doc.kind] ?? [
      'Partly scanned',
      `${doc.withText} of ${doc.total} pages have text; the others are scans or pictures`,
    ];
    label.textContent = text;
    label.title = tip;
    label.removeAttribute('aria-label');
  }

  const target = textSummary(hasDocument() ? targets() : []);
  for (const id of Object.keys(CONVERT_TIP)) {
    const b = byId<HTMLButtonElement>(id);
    const waiting = target.kind === 'checking' && slow;
    const noText = target.kind === 'image';
    b.disabled = waiting || noText;
    b.classList.toggle('checking', waiting);
    b.title = waiting
      ? 'Checking which pages have text…'
      : noText
        ? target.total === S.pord.length
          ? 'This PDF has no text (it looks scanned). Use Save as PDF, JPG or PNG instead.'
          : 'The selected pages have no text (they look scanned)'
        : CONVERT_TIP[id]!;
  }
}

/** `getTargets` gives the pages Word/Excel would convert (all pages, or the selection). */
export function initTextCheck(getTargets: () => readonly number[]): void {
  targets = getTargets;
  onDocumentChange((kind) => {
    if (kind === 'open') {
      generation++;
      known.clear();
    }
    void run();
    updateTextStatus();
  });
  updateTextStatus();
}
