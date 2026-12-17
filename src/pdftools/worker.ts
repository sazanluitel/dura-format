/** Runs Compress PDF off the main thread: a large PDF can take minutes, and the window must stay usable. */
import { compressPdf, type Codec, type CompressOutput, type Pixels } from './compressPdf';
import { fitLevel, levelSettings, MIN_LEVEL } from './compressMath';
import { mozjpeg, resizer } from '../imagetools/codecs';
import type { CompressReply, CompressRequest } from './protocol';

const asImageData = (p: Pixels): ImageData =>
  p instanceof ImageData ? p : new ImageData(new Uint8ClampedArray(p.data), p.width, p.height);

const codec: Codec = {
  async decodeJpeg(bytes) {
    // As stored: PDF viewers ignore a JPEG's EXIF turn and its embedded colour profile.
    const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: 'image/jpeg' }), {
      imageOrientation: 'none',
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This computer cannot draw the picture');
      ctx.drawImage(bitmap, 0, 0);
      return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  },
  async resize(img, width, height) {
    const resize = await resizer();
    return resize(asImageData(img), { width, height, method: 'lanczos3', fitMethod: 'stretch' });
  },
  async encodeJpeg(img, quality, gray) {
    const encode = await mozjpeg();
    // MozJPEG colour spaces: 1 = grayscale, 3 = YCbCr.
    const out = await encode(asImageData(img), { quality, color_space: gray ? 1 : 3 });
    return new Uint8Array(out);
  },
};

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<CompressRequest>) => void) | null;
  postMessage(message: CompressReply, transfer?: Transferable[]): void;
};

async function run(req: CompressRequest): Promise<void> {
  const bytes = new Uint8Array(req.bytes);
  let pass = 1;
  let passes = 1;
  const progress = (done: number, total: number) =>
    scope.postMessage({ id: req.id, type: 'progress', pass, passes, done, total });
  const at = (level: number): Promise<CompressOutput> =>
    compressPdf(bytes, { ...levelSettings(level), onImage: progress }, codec);

  let out: CompressOutput;
  let level: number;
  let fits = true;
  if (req.mode === 'level') {
    level = req.level;
    out = await at(level);
  } else if (bytes.length <= req.target) {
    // Already small enough: the lightest pass still tidies it without touching quality much.
    level = MIN_LEVEL;
    out = await at(level);
  } else {
    let first: CompressOutput | null = null;
    const r = await fitLevel(
      async (l) => {
        const o = await at(l);
        first ??= o;
        return { size: o.bytes.length, result: o };
      },
      req.target,
      {
        onPass: (p, max) => {
          pass = p;
          // With no image to redo, every pass gives the same file; one is enough.
          passes = first && first.stats.candidates === 0 ? 1 : max;
        },
        stop: () => first !== null && first.stats.candidates === 0,
      },
    );
    out = r.result;
    level = r.level;
    fits = r.fits;
  }
  const b = out.bytes;
  const whole = b.byteOffset === 0 && b.byteLength === b.buffer.byteLength;
  const buffer = (whole ? b.buffer : b.slice().buffer) as ArrayBuffer;
  scope.postMessage({ id: req.id, type: 'done', bytes: buffer, level, fits, stats: out.stats }, [buffer]);
}

let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e) => {
  const req = e.data;
  queue = queue.then(() =>
    run(req).catch((err: unknown) => {
      console.error('Compress PDF failed', err);
      scope.postMessage({
        id: req.id,
        type: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    }),
  );
};
