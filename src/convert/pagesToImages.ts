import { S } from '../state';
import { toast } from '../ui/dom';
import { platform } from '../platform';
import { renderComposite } from '../render/composite';
import { exportScale, pageImageFileName } from './imageMath';

export type ImageFormat = 'jpg' | 'png';

const JPEG_QUALITY = 0.92;

/**
 * Saves each page (with everything placed on it) as its own image at 200 dpi, one file at a time so a
 * long document never holds more than one page image in memory.
 */
export async function savePagesAsImages(pages: readonly number[], format: ImageFormat): Promise<void> {
  if (!pages.length) throw new Error('There are no pages to save');
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  let saved = 0;
  for (const p of pages) {
    const size = S.pages[p];
    if (!size) throw new Error(`Page ${p + 1} is not part of the open document`);
    if (pages.length > 1) toast(`Saving page ${saved + 1} of ${pages.length}…`);
    const job = renderComposite(p, exportScale(size.w, size.h), 1);
    try {
      if (!(await job.promise)) throw new Error('Drawing the page was cancelled');
      const blob = await new Promise<Blob | null>((resolve) =>
        job.canvas.toBlob(resolve, mime, format === 'jpg' ? JPEG_QUALITY : undefined),
      );
      if (!blob) throw new Error('The page is too large to save as an image');
      const name = pageImageFileName(S.name, S.pord.indexOf(p) + 1, format);
      await platform().saveCopy(new Uint8Array(await blob.arrayBuffer()), name);
      saved++;
    } finally {
      job.canvas.width = job.canvas.height = 0;
    }
  }
  toast(saved === 1 ? 'Saved 1 page as an image' : `Saved ${saved} pages as images`);
}
