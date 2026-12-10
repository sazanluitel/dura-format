import type { OpenedFile } from '../platform';
import { imagePageSize, jpegOrientation, sniffImage } from './imageMath';

// Larger images are scaled down when they have to be redrawn; the PDF would otherwise be huge and slow.
const MAX_REDRAW_PIXELS = 50_000_000;

/** Draws an image the browser can read (any format, turned upright) into PNG bytes. */
async function redrawAsPng(file: OpenedFile): Promise<Uint8Array> {
  const blob = new Blob([file.bytes as Uint8Array<ArrayBuffer>]);
  const probe = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const s = Math.min(1, Math.sqrt(MAX_REDRAW_PIXELS / (probe.width * probe.height)));
  const w = Math.max(1, Math.round(probe.width * s));
  const h = Math.max(1, Math.round(probe.height * s));
  probe.close();
  const bmp = await createImageBitmap(blob, {
    imageOrientation: 'from-image',
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: 'high',
  });
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const png = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'));
  c.width = c.height = 0;
  if (!png) throw new Error('Could not convert the image');
  return new Uint8Array(await png.arrayBuffer());
}

/**
 * Makes one PDF with a page per image, in the given order. Upright JPEG and PNG files are embedded as they
 * are (no quality loss); other formats and turned phone photos are redrawn first.
 */
export async function imagesToPdf(files: readonly OpenedFile[]): Promise<Uint8Array> {
  if (!files.length) throw new Error('No images were chosen');
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  for (const f of files) {
    try {
      const kind = sniffImage(f.bytes);
      let img;
      if (kind === 'jpeg' && jpegOrientation(f.bytes) === 1) img = await doc.embedJpg(f.bytes);
      else if (kind === 'png')
        img = await doc.embedPng(f.bytes).catch(async () => doc.embedPng(await redrawAsPng(f)));
      else img = await doc.embedPng(await redrawAsPng(f));
      const { w, h } = imagePageSize(img.width, img.height);
      doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    } catch (err) {
      console.error(err);
      throw new Error(`${f.name} is not an image this browser can read`, { cause: err });
    }
  }
  return doc.save();
}
