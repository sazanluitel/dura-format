/**
 * Decodes, turns, resizes and encodes images off the main thread, so the window never freezes. Codecs
 * (jSquash: MozJPEG, libwebp, libavif, OxiPNG; Apache-2.0 and BSD) load the first time they are needed.
 */
import jpegWasm from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url';
import webpWasm from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import webpSimdWasm from '@jsquash/webp/codec/enc/webp_enc_simd.wasm?url';
import avifWasm from '@jsquash/avif/codec/enc/avif_enc.wasm?url';
import oxipngWasm from '@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url';
import resizeWasm from '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm?url';
import type { EncodeRequest, WorkerReply } from './protocol';
import { outputSize, type OutFormat } from './options';

type Encoder = (img: ImageData, quality: number) => Promise<ArrayBuffer>;

const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => {
    p ??= make().catch((err: unknown) => {
      p = null;
      throw err;
    });
    return p;
  };
};

const encoders: Record<OutFormat, () => Promise<Encoder>> = {
  jpeg: once(async () => {
    const m = await import('@jsquash/jpeg/encode.js');
    await m.init({ locateFile: () => jpegWasm });
    return (img, quality) => m.default(img, { quality });
  }),
  webp: once(async () => {
    const m = await import('@jsquash/webp/encode.js');
    await m.init({ locateFile: (p: string) => (p.includes('simd') ? webpSimdWasm : webpWasm) });
    return (img, quality) => m.default(img, { quality });
  }),
  avif: once(async () => {
    const m = await import('@jsquash/avif/encode.js');
    await m.init({ locateFile: () => avifWasm });
    // Speed 6 of 10: a good balance; slower settings take minutes on large photos for little gain.
    return (img, quality) => m.default(img, { quality, speed: 6 });
  }),
  png: once(async () => {
    const m = await import('@jsquash/oxipng/optimise.js');
    await m.init(oxipngWasm);
    return (img) => m.default(img, { level: 2, optimiseAlpha: true });
  }),
};

const resizer = once(async () => {
  const m = await import('@jsquash/resize');
  await m.initResize(resizeWasm);
  return m.default;
});

/**
 * Decoding a large photo is the slowest step, and the target-size search encodes the same picture many
 * times, so the last decoded picture (and the last resized one) are kept.
 */
let decoded: { key: string; img: ImageData } | null = null;
let resized: { key: string; img: ImageData } | null = null;

async function decode(req: EncodeRequest): Promise<ImageData> {
  const key = `${req.sourceKey}|${req.turns}|${req.flipX}|${req.flipY}`;
  if (decoded?.key === key) return decoded.img;
  if (!req.bytes && !req.pixels) throw new Error('The picture was not sent');
  decoded = resized = null;
  let bitmap: ImageBitmap;
  if (req.pixels) bitmap = await createImageBitmap(req.pixels);
  // The photo's own rotation (EXIF) is applied here, since the copy will not carry EXIF.
  else
    bitmap = await createImageBitmap(new Blob([req.bytes!], { type: req.mime }), {
      imageOrientation: 'from-image',
    });
  const swap = req.turns % 2 === 1;
  const w = swap ? bitmap.height : bitmap.width;
  const h = swap ? bitmap.width : bitmap.height;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This computer cannot draw the picture');
  ctx.translate(w / 2, h / 2);
  ctx.scale(req.flipX ? -1 : 1, req.flipY ? -1 : 1);
  ctx.rotate((req.turns * Math.PI) / 2);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  const img = ctx.getImageData(0, 0, w, h);
  decoded = { key, img };
  return img;
}

async function sized(req: EncodeRequest, full: ImageData): Promise<ImageData> {
  const [rw, rh] = outputSize(full.width, full.height, req.resize);
  const scale = Math.min(1, Math.max(0, req.scale));
  const width = Math.max(1, Math.round(rw * scale));
  const height = Math.max(1, Math.round(rh * scale));
  if (width >= full.width && height >= full.height) return full;
  const key = `${decoded?.key}|${width}x${height}`;
  if (resized?.key === key) return resized.img;
  const resize = await resizer();
  // Lanczos keeps photos sharp when they are made smaller. It works in place, so it gets a copy.
  const copy = new ImageData(new Uint8ClampedArray(full.data), full.width, full.height);
  const img = await resize(copy, {
    width,
    height,
    method: 'lanczos3',
    fitMethod: 'stretch',
    premultiply: true,
    linearRGB: true,
  });
  resized = { key, img };
  return img;
}

/** JPEG has no transparency: transparent parts become white, as on paper, not black. */
function onWhite(img: ImageData): ImageData {
  const d = img.data;
  let alpha = false;
  for (let i = 3; i < d.length; i += 4)
    if (d[i] !== 255) {
      alpha = true;
      break;
    }
  if (!alpha) return img;
  const out = new Uint8ClampedArray(d);
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3]! / 255;
    out[i] = out[i]! * a + 255 * (1 - a);
    out[i + 1] = out[i + 1]! * a + 255 * (1 - a);
    out[i + 2] = out[i + 2]! * a + 255 * (1 - a);
    out[i + 3] = 255;
  }
  return new ImageData(out, img.width, img.height);
}

async function encode(req: EncodeRequest): Promise<WorkerReply> {
  const full = await decode(req);
  let img = await sized(req, full);
  if (req.format === 'jpeg') img = onWhite(img);
  const enc = await encoders[req.format]();
  const bytes = await enc(img, Math.min(100, Math.max(1, Math.round(req.quality))));
  return { id: req.id, ok: true, bytes, width: img.width, height: img.height };
}

// The project's types describe a window; inside this worker only these two members are used.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<EncodeRequest | { type: 'forget' }>) => void) | null;
  postMessage(message: WorkerReply, transfer?: Transferable[]): void;
};

scope.onmessage = (e) => {
  const req = e.data;
  if ('type' in req && req.type === 'forget') {
    queue = queue.then(() => {
      decoded = resized = null;
    });
    return;
  }
  const r = req as EncodeRequest;
  // One job at a time: a job that arrives while another awaits its decode must find that decode done.
  queue = queue.then(() => run(r));
};

let queue: Promise<void> = Promise.resolve();

function run(r: EncodeRequest): Promise<void> {
  return encode(r).then(
    (reply) => {
      if (reply.ok) scope.postMessage(reply, [reply.bytes]);
      else scope.postMessage(reply);
    },
    (err: unknown) => {
      console.error('Image encoding failed', err);
      const reply: WorkerReply = {
        id: r.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      scope.postMessage(reply);
    },
  );
}
