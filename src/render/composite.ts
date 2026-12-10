import { RenderingCancelledException, type RenderTask } from 'pdfjs-dist';
import { S, type Item } from '../state';
import { proxyOf } from '../document/sources';
import { itemSize } from '../items/items';
import { drawTextItem, fontSpec } from '../annotate/text';
import { paintInk } from '../annotate/ink';

export interface CompositeJob {
  canvas: HTMLCanvasElement;
  /** Resolves true when the picture is complete, false if it was cancelled first. */
  promise: Promise<boolean>;
  cancel(): void;
}

const images = new Map<string, Promise<HTMLImageElement>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    const img = new Image();
    img.src = src;
    p = img.decode().then(() => img);
    // A failed decode is not cached, so a later attempt can succeed.
    p.catch(() => images.delete(src));
    images.set(src, p);
  }
  return p;
}

/** Forgets decoded images; call when the image library changes so stale images are not kept alive. */
export function clearImageCache(): void {
  images.clear();
}

const itemsOn = (p: number): Item[] => S.items.filter((it) => it.p === p);

/**
 * Describes everything that changes how page p looks. A cached picture of the page is stale when this
 * changes. Image data is represented by its length, so huge data URLs are not compared.
 */
export function pageVersion(p: number): string {
  return JSON.stringify([
    S.prot[p] ?? 0,
    S.pages[p],
    itemsOn(p).map((it) =>
      it.kind === 'img' ? [it, itemSize(it), S.a[it.t]?.out?.length ?? 0] : [it, itemSize(it)],
    ),
    S.strokes.filter((s) => s.p === p),
  ]);
}

/** Draws images and text placed on page p, at k pixels per point. Waits for images and fonts first. */
async function drawItems(ctx: CanvasRenderingContext2D, p: number, k: number): Promise<void> {
  const list = itemsOn(p);
  const ready = await Promise.all(
    list.map(async (it) => {
      if (it.kind === 'text') {
        if (!it.text.trim()) return null;
        await document.fonts.load(fontSpec(it, 16), it.text).catch((err: unknown) => {
          console.warn('Could not load a font for a page preview', err);
        });
        return { it, img: null };
      }
      const out = S.a[it.t]?.out;
      if (!out) return null;
      try {
        return { it, img: await loadImage(out) };
      } catch (err) {
        console.warn('Could not draw an image on a page preview', err);
        return null;
      }
    }),
  );
  for (const r of ready) {
    if (!r) continue;
    const { it, img } = r;
    const { w, h } = itemSize(it);
    ctx.save();
    // Items turn around their centre, as on screen (CSS rotate with the default origin).
    ctx.translate((it.x + w / 2) * k, (it.y + h / 2) * k);
    ctx.rotate(((it.r || 0) * Math.PI) / 180);
    ctx.translate((-w / 2) * k, (-h / 2) * k);
    if (img) ctx.drawImage(img, 0, 0, w * k, h * k);
    else if (it.kind === 'text') drawTextItem(ctx, it, k);
    ctx.restore();
  }
}

function drawInk(ctx: CanvasRenderingContext2D, p: number, k: number): void {
  if (!S.strokes.some((s) => s.p === p)) return;
  const ink = document.createElement('canvas');
  ink.width = ctx.canvas.width;
  ink.height = ctx.canvas.height;
  const ictx = ink.getContext('2d');
  if (!ictx) return;
  paintInk(ictx, p, k);
  ctx.save();
  // Same as the ink layer on screen (mix-blend-mode: multiply), so highlights do not hide the text.
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(ink, 0, 0);
  ctx.restore();
  ink.width = ink.height = 0;
}

/**
 * Renders page p as it will be saved (page, placed images and text, drawings) at `scale` CSS pixels per
 * point, sharp for the screen's pixel ratio (or `pixelRatio`, e.g. 1 when saving at an exact size).
 */
export function renderComposite(
  p: number,
  scale: number,
  pixelRatio = window.devicePixelRatio || 1,
): CompositeJob {
  const page = proxyOf(p);
  if (!page) throw new Error(`Page ${p + 1} is not part of the open document`);
  if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError(`Invalid preview scale ${scale}`);
  const dpr = pixelRatio;
  const rotation = (page.rotate + (S.prot[p] ?? 0)) % 360;
  const vp = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width * dpr));
  canvas.height = Math.max(1, Math.floor(vp.height * dpr));
  let cancelled = false;
  let task: RenderTask | null = null;

  const promise = (async () => {
    task = page.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
    try {
      await task.promise;
    } catch (err) {
      if (err instanceof RenderingCancelledException) return false;
      throw err;
    }
    if (cancelled) return false;
    // Taken after pdf.js, which sets up the context the way it needs it.
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available');
    await drawItems(ctx, p, scale * dpr);
    if (cancelled) return false;
    drawInk(ctx, p, scale * dpr);
    return true;
  })();

  return {
    canvas,
    promise,
    cancel() {
      cancelled = true;
      task?.cancel();
    },
  };
}
