export const MAX_IMAGE_SIDE = 1600;
const ALPHA_THRESHOLD = 12;

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Bounding box of pixels that are not (almost) fully transparent, or null if the image is empty. */
export function opaqueBounds(rgba: Uint8ClampedArray, W: number, H: number): Bounds | null {
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if ((rgba[(y * W + x) * 4 + 3] ?? 0) > ALPHA_THRESHOLD) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      resolve(im);
    };
    im.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image could not be decoded'));
    };
    im.src = url;
  });
}

/**
 * Prepares an uploaded image exactly as uploaded: scaled to at most 1600 px on the long side and with
 * fully transparent margins trimmed. No other processing.
 */
export async function processImage(blob: Blob): Promise<{ out: string; ratio: number }> {
  const im = await loadImage(blob);
  const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(im.width, im.height));
  const W = Math.max(1, Math.round(im.width * k));
  const H = Math.max(1, Math.round(im.height * k));
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(im, 0, 0, W, H);
  const b = opaqueBounds(ctx.getImageData(0, 0, W, H).data, W, H);
  let out = c;
  if (b && (b.x1 - b.x0 < W - 1 || b.y1 - b.y0 < H - 1)) {
    out = document.createElement('canvas');
    out.width = b.x1 - b.x0 + 1;
    out.height = b.y1 - b.y0 + 1;
    out.getContext('2d')?.drawImage(c, -b.x0, -b.y0);
  }
  return { out: out.toDataURL('image/png'), ratio: out.width / out.height };
}
