import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { platform } from '../platform';
import { buildPdf } from './exportPdf';

let printing = false;

/** Builds a PDF of the pages (with everything placed on them) and opens the print dialog for it. */
export async function printPages(pages: readonly number[] = S.pord): Promise<void> {
  if (printing || !pages.length) return;
  printing = true;
  const button = byId<HTMLButtonElement>('bPrint');
  button.disabled = true;
  toast('Preparing to print…');
  try {
    await platform().printPdf(await buildPdf(pages));
  } catch (e) {
    console.error(e);
    toast(`Could not print: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    printing = false;
    button.disabled = false;
  }
}

export const isPrinting = (): boolean => printing;
