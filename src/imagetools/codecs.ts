/**
 * The jSquash codecs (MozJPEG, libwebp, libavif, OxiPNG, resize; Apache-2.0 and BSD), each loaded the first
 * time it is needed. Used only inside workers.
 */
import jpegWasm from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url';
import webpWasm from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import webpSimdWasm from '@jsquash/webp/codec/enc/webp_enc_simd.wasm?url';
import avifWasm from '@jsquash/avif/codec/enc/avif_enc.wasm?url';
import oxipngWasm from '@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url';
import resizeWasm from '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm?url';
import type { OutFormat } from './options';

export type Encoder = (img: ImageData, quality: number) => Promise<ArrayBuffer>;

/** Loads once; a failed load is tried again next time. */
export const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => {
    p ??= make().catch((err: unknown) => {
      p = null;
      throw err;
    });
    return p;
  };
};

export const mozjpeg = once(async () => {
  const m = await import('@jsquash/jpeg/encode.js');
  await m.init({ locateFile: () => jpegWasm });
  return m.default;
});

export const encoders: Record<OutFormat, () => Promise<Encoder>> = {
  jpeg: once(async () => {
    const encode = await mozjpeg();
    return (img, quality) => encode(img, { quality });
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

export const resizer = once(async () => {
  const m = await import('@jsquash/resize');
  await m.initResize(resizeWasm);
  return m.default;
});
