import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, StandardFonts } from 'pdf-lib';
import { zlibSync } from 'fflate';
import {
  compressedName,
  fitLevel,
  jpegComponents,
  levelName,
  levelSettings,
  parsePdfSettings,
  planImage,
  targetPixels,
  toRgba,
  undoPngPredictor,
  undoTiffPredictor,
  type ImageFacts,
} from '../../src/pdftools/compressMath';
import { compressPdf, LockedPdfError, type Codec, type Pixels } from '../../src/pdftools/compressPdf';

/** Just enough of a JPEG for the component check: SOI, SOF0 with `n` components, EOI, padded to `size`. */
function fakeJpeg(n: number, w: number, h: number, size = 64): Uint8Array {
  const sof = [0xff, 0xc0, 0, 8 + 3 * n, 8, h >> 8, h & 255, w >> 8, w & 255, n];
  for (let i = 0; i < n; i++) sof.push(i + 1, 0x11, 0);
  const head = [0xff, 0xd8, ...sof];
  const out = new Uint8Array(Math.max(size, head.length + 2));
  out.set(head);
  out.set([0xff, 0xd9], out.length - 2);
  return out;
}

function fakeCodec(
  opts: { jpegSize?: number } = {},
): Codec & { encoded: { w: number; h: number; gray: boolean; q: number }[] } {
  const encoded: { w: number; h: number; gray: boolean; q: number }[] = [];
  return {
    encoded,
    decodeJpeg: async (b) => {
      const h = (b[7]! << 8) | b[8]!;
      const w = (b[9]! << 8) | b[10]!;
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    },
    resize: async (_img, width, height): Promise<Pixels> => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    }),
    encodeJpeg: async (img, q, gray) => {
      encoded.push({ w: img.width, h: img.height, gray, q });
      return fakeJpeg(gray ? 1 : 3, img.width, img.height, opts.jpegSize);
    },
  };
}

/** Noise does not pack, so the Flate image stays large, like a real photo. */
function noise(n: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    out[i] = x >> 16;
  }
  return out;
}

async function pdfWithImages(): Promise<{ bytes: Uint8Array; orphan: string }> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const ctx = doc.context;
  const w = 3000;
  const h = 2000;
  const photo = ctx.register(
    ctx.flateStream(noise(w * h * 3), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: w,
      Height: h,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
    }),
  );
  const mask = ctx.register(
    ctx.flateStream(noise(100 * 100, 3), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 100,
      Height: 100,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
    }),
  );
  (ctx.lookup(photo) as PDFRawStream).dict.set(PDFName.of('SMask'), mask);
  const scan = ctx.register(
    ctx.stream(fakeJpeg(1, 400, 300, 40000), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 400,
      Height: 300,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
    }),
  );
  const cmyk = ctx.register(
    ctx.stream(fakeJpeg(4, 400, 300, 40000), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 400,
      Height: 300,
      ColorSpace: 'DeviceCMYK',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
    }),
  );
  page.node.setXObject(PDFName.of('Im1'), photo);
  page.node.setXObject(PDFName.of('Im2'), scan);
  page.node.setXObject(PDFName.of('Im3'), cmyk);
  const orphan = ctx.register(ctx.stream(noise(5000), {}));
  return { bytes: await doc.save(), orphan: orphan.toString() };
}

function imagesOf(doc: PDFDocument): Map<number, PDFRawStream> {
  const out = new Map<number, PDFRawStream>();
  for (const [ref, o] of doc.context.enumerateIndirectObjects())
    if (o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
      out.set(ref.objectNumber, o);
  return out;
}

const facts = (f: Partial<ImageFacts>): ImageFacts => ({
  width: 1000,
  height: 800,
  bitsPerComponent: 8,
  filters: ['DCTDecode'],
  components: 3,
  imageMask: false,
  hasDecode: false,
  colorKeyMask: false,
  isSoftMask: false,
  size: 100_000,
  ...f,
});

describe('compress levels', () => {
  it('goes from print quality to screen quality', () => {
    expect(levelSettings(0)).toEqual({ quality: 85, dpi: 300 });
    expect(levelSettings(100)).toEqual({ quality: 30, dpi: 72 });
    const mid = levelSettings(50);
    expect(mid.dpi).toBeGreaterThan(140);
    expect(mid.dpi).toBeLessThan(155);
    expect(levelSettings(-5)).toEqual(levelSettings(0));
    expect(levelSettings(Number.NaN)).toEqual(levelSettings(50));
    expect([0, 50, 100].map(levelName)).toEqual(['Light', 'Medium', 'Strong']);
  });

  it('sizes images for the page they are on, never enlarging', () => {
    // A4 long side at 150 dpi: 842 / 72 * 150 = 1754 px.
    expect(targetPixels(3508, 2480, 842, 150)).toEqual([1754, 1240]);
    expect(targetPixels(800, 600, 842, 150)).toEqual([800, 600]);
    expect(targetPixels(0, 5, 842, 150)).toEqual([1, 5]);
  });
});

describe('planImage', () => {
  it('redoes 8-bit gray and colour photos', () => {
    expect(planImage(facts({}))).toEqual({ redo: true, source: 'jpeg', components: 3 });
    expect(planImage(facts({ filters: ['FlateDecode'], components: 1 }))).toEqual({
      redo: true,
      source: 'pixels',
      components: 1,
    });
    expect(planImage(facts({ filters: [] }))).toMatchObject({ redo: true, source: 'pixels' });
  });

  it('keeps what JPEG would change or break', () => {
    for (const f of [
      { imageMask: true },
      { isSoftMask: true },
      { colorKeyMask: true },
      { hasDecode: true },
      { bitsPerComponent: 1 },
      { components: 4 },
      { components: 0 },
      { size: 1000 },
      { filters: ['JPXDecode'] },
      { filters: ['ASCII85Decode', 'DCTDecode'] },
      { width: 20000, height: 20000 },
    ])
      expect(planImage(facts(f)).redo).toBe(false);
  });
});

describe('stream helpers', () => {
  it('reads the component count of a JPEG', () => {
    expect(jpegComponents(fakeJpeg(1, 10, 10))).toBe(1);
    expect(jpegComponents(fakeJpeg(3, 10, 10))).toBe(3);
    expect(jpegComponents(fakeJpeg(4, 10, 10))).toBe(4);
    expect(jpegComponents(new Uint8Array([1, 2, 3]))).toBe(0);
  });

  it('undoes PNG predictors', () => {
    // 2x2 gray: row 0 Sub, row 1 Up.
    const data = Uint8Array.from([1, 10, 5, 2, 1, 1]);
    expect([...undoPngPredictor(data, 2, 2, 1)]).toEqual([10, 15, 11, 16]);
    const paeth = Uint8Array.from([0, 10, 20, 4, 1, 1]);
    expect([...undoPngPredictor(paeth, 2, 2, 1)]).toEqual([10, 20, 11, 21]);
    expect(() => undoPngPredictor(Uint8Array.from([9, 1]), 1, 1, 1)).toThrow();
    expect(() => undoPngPredictor(Uint8Array.from([0]), 1, 1, 1)).toThrow();
  });

  it('undoes the TIFF predictor', () => {
    expect([...undoTiffPredictor(Uint8Array.from([10, 1, 2, 5, 250, 10]), 3, 2, 1)]).toEqual([
      10, 11, 13, 5, 255, 9,
    ]);
  });

  it('spreads gray to RGBA', () => {
    expect([...toRgba(Uint8Array.from([7]), 1, 1, 1)]).toEqual([7, 7, 7, 255]);
    expect(() => toRgba(Uint8Array.from([7]), 1, 1, 3)).toThrow();
  });

  it('names the copy', () => {
    expect(compressedName('Report.PDF')).toBe('Report-compressed.pdf');
    expect(compressedName('.pdf')).toBe('document-compressed.pdf');
  });

  it('reads stored settings safely', () => {
    expect(parsePdfSettings(null)).toEqual({ mode: 'level', level: 50, target: 2 * 1024 * 1024 });
    expect(parsePdfSettings({ mode: 'target', level: 900, target: 10 })).toEqual({
      mode: 'target',
      level: 100,
      target: 1024,
    });
  });
});

describe('fitLevel', () => {
  // File size falls as the level rises.
  const sizeAt = (l: number) => 1000 - 8 * l;

  it('finds the lightest level that fits, within the pass budget', async () => {
    const tried: number[] = [];
    const r = await fitLevel(async (l) => {
      tried.push(l);
      return { size: sizeAt(l), result: l };
    }, 600);
    expect(tried[0]).toBe(100);
    expect(tried.length).toBeLessThanOrEqual(5);
    expect(r.fits).toBe(true);
    expect(sizeAt(r.level)).toBeLessThanOrEqual(600);
    // 50 is the exact answer; the search may stop a few steps above it.
    expect(r.level).toBeGreaterThanOrEqual(50);
    expect(r.level).toBeLessThanOrEqual(63);
  });

  it('stops after one pass when even the strongest does not fit', async () => {
    let passes = 0;
    const r = await fitLevel(async (l) => {
      passes++;
      return { size: sizeAt(l), result: l };
    }, 100);
    expect(passes).toBe(1);
    expect(r).toMatchObject({ fits: false, level: 100 });
  });

  it('stops early when told more passes cannot help', async () => {
    let passes = 0;
    await fitLevel(
      async () => {
        passes++;
        return { size: 10, result: 0 };
      },
      100,
      { stop: () => true },
    );
    expect(passes).toBe(1);
  });
});

// Builds and inflates an 18 MB image; slow on a busy machine.
describe('compressPdf', { timeout: 30_000 }, () => {
  it('redoes photos and scans, keeps masks and CMYK, and drops orphans', async () => {
    const { bytes, orphan } = await pdfWithImages();
    const codec = fakeCodec();
    const progress: [number, number][] = [];
    const out = await compressPdf(
      bytes,
      { ...levelSettings(50), onImage: (d, t) => progress.push([d, t]) },
      codec,
    );
    expect(out.stats).toEqual({ images: 4, candidates: 2, replaced: 2 });
    expect(progress.at(-1)).toEqual([2, 2]);
    expect(out.bytes.length).toBeLessThan(bytes.length / 10);

    const doc = await PDFDocument.load(out.bytes);
    const imgs = [...imagesOf(doc).values()];
    const n = (s: PDFRawStream, k: string) => (s.dict.get(PDFName.of(k)) as PDFNumber).asNumber();
    const photo = imgs.find((s) => s.dict.has(PDFName.of('SMask')))!;
    expect(photo.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
    expect(photo.dict.has(PDFName.of('DecodeParms'))).toBe(false);
    // 842 pt page at 147 dpi: long side about 1719 px, from 3000.
    const { dpi } = levelSettings(50);
    expect(n(photo, 'Width')).toBe(Math.round((3000 * ((842 / 72) * dpi)) / 3000));
    expect(jpegComponents(photo.contents)).toBe(3);
    const mask = doc.context.lookup(photo.dict.get(PDFName.of('SMask')) as PDFRef) as PDFRawStream;
    expect(mask.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('FlateDecode'));
    expect(n(mask, 'Width')).toBe(100);
    const cmyk = imgs.find((s) => s.dict.get(PDFName.of('ColorSpace')) === PDFName.of('DeviceCMYK'))!;
    expect(cmyk.contents.length).toBe(40000);
    expect(codec.encoded.find((e) => e.gray)).toMatchObject({ w: 400, h: 300 });
    expect(doc.context.enumerateIndirectObjects().some(([r]) => r.toString() === orphan)).toBe(false);
  });

  it('keeps an image when the new copy would not be clearly smaller', async () => {
    const { bytes } = await pdfWithImages();
    const out = await compressPdf(bytes, levelSettings(0), fakeCodec({ jpegSize: 39000 }));
    // The photo still shrinks (it is huge); the 40 KB scan does not, since 39 KB saves under 10%.
    expect(out.stats.replaced).toBe(1);
  });

  it('packs unpacked page content and leaves text-only PDFs readable', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage();
    for (let i = 0; i < 40; i++)
      page.drawText(`Line ${i} of plain text`, { x: 40, y: 800 - i * 18, size: 12, font });
    const raw = await doc.save({ useObjectStreams: false });
    // pdf-lib packs content itself; unpack it to stand in for writers that do not.
    const loose = await PDFDocument.load(raw);
    for (const [ref, o] of loose.context.enumerateIndirectObjects()) {
      if (o instanceof PDFRawStream && o.dict.get(PDFName.of('Filter')) === PDFName.of('FlateDecode')) {
        const { unzlibSync } = await import('fflate');
        const dict = o.dict.clone(loose.context);
        dict.delete(PDFName.of('Filter'));
        loose.context.assign(ref, PDFRawStream.of(dict, unzlibSync(o.contents)));
      }
    }
    const before = await loose.save({ useObjectStreams: false });
    const out = await compressPdf(before, levelSettings(50), fakeCodec());
    expect(out.stats).toEqual({ images: 0, candidates: 0, replaced: 0 });
    expect(out.bytes.length).toBeLessThan(before.length);
    const again = await PDFDocument.load(out.bytes);
    expect(again.getPageCount()).toBe(1);
  });

  it('reads Flate images with a PNG predictor', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const w = 200;
    const h = 150;
    const rows = new Uint8Array((w * 3 + 1) * h);
    const px = noise(w * h * 3, 11);
    for (let y = 0; y < h; y++) rows.set(px.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
    const ctx = doc.context;
    const ref = ctx.register(
      ctx.stream(zlibSync(rows), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: w,
        Height: h,
        ColorSpace: 'DeviceRGB',
        BitsPerComponent: 8,
        Filter: 'FlateDecode',
        DecodeParms: { Predictor: 15, Colors: 3, Columns: w },
      }),
    );
    page.node.setXObject(PDFName.of('Im1'), ref);
    const codec = fakeCodec();
    const out = await compressPdf(await doc.save(), levelSettings(0), codec);
    expect(out.stats.replaced).toBe(1);
    expect(codec.encoded[0]).toMatchObject({ w, h, gray: false, q: 85 });
  });

  it('refuses a password-protected PDF', async () => {
    const bytes = new Uint8Array(readFileSync('tests/fixtures/password.pdf'));
    await expect(compressPdf(bytes, levelSettings(50), fakeCodec())).rejects.toBeInstanceOf(LockedPdfError);
  });
});
