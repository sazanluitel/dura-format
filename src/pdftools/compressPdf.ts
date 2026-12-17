/**
 * Compress PDF: re-encodes photos and scans as smaller JPEGs, packs unpacked streams, and drops objects
 * nothing points to. Text, fonts and vector drawings are not touched, so they stay sharp and selectable.
 * Image decoding and encoding are passed in, so this runs in a worker and in tests alike.
 */
import {
  ParseSpeeds,
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFContext,
  type PDFObject,
} from 'pdf-lib';
import { inflateSync, unzlibSync, zlibSync } from 'fflate';
import {
  KEEP_RATIO,
  jpegComponents,
  planImage,
  targetPixels,
  toRgba,
  undoPngPredictor,
  undoTiffPredictor,
  type ImageFacts,
  type LevelSettings,
} from './compressMath';

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Codec {
  /** RGBA pixels of a JPEG, as stored: no EXIF turn and no colour profile applied (PDF ignores both). */
  decodeJpeg(bytes: Uint8Array): Promise<Pixels>;
  resize(img: Pixels, width: number, height: number): Promise<Pixels>;
  /** A baseline or progressive JPEG with 1 component when `gray`, else 3. */
  encodeJpeg(img: Pixels, quality: number, gray: boolean): Promise<Uint8Array>;
}

export interface CompressStats {
  /** Images in the PDF. */
  images: number;
  /** Images that could be redone (8-bit gray or colour photos and scans). */
  candidates: number;
  /** Images that were replaced by a smaller copy. */
  replaced: number;
}

export interface CompressOutput {
  bytes: Uint8Array;
  stats: CompressStats;
}

export interface CompressOptions extends LevelSettings {
  onImage?: (done: number, total: number) => void;
}

/** Long side of A4, for images no page shows directly (in annotations or patterns). */
const DEFAULT_PAGE_LONG = 842;
const STREAM_PACK_MIN = 256;

const N = {
  Type: PDFName.of('Type'),
  Subtype: PDFName.of('Subtype'),
  Image: PDFName.of('Image'),
  Form: PDFName.of('Form'),
  XObject: PDFName.of('XObject'),
  Resources: PDFName.of('Resources'),
  Filter: PDFName.of('Filter'),
  DecodeParms: PDFName.of('DecodeParms'),
  Width: PDFName.of('Width'),
  Height: PDFName.of('Height'),
  BitsPerComponent: PDFName.of('BitsPerComponent'),
  ColorSpace: PDFName.of('ColorSpace'),
  ImageMask: PDFName.of('ImageMask'),
  Decode: PDFName.of('Decode'),
  Mask: PDFName.of('Mask'),
  SMask: PDFName.of('SMask'),
  Length: PDFName.of('Length'),
  DL: PDFName.of('DL'),
  N: PDFName.of('N'),
  Predictor: PDFName.of('Predictor'),
  Colors: PDFName.of('Colors'),
  Columns: PDFName.of('Columns'),
  DCTDecode: PDFName.of('DCTDecode'),
  FlateDecode: PDFName.of('FlateDecode'),
};

const SKIP_PACK_TYPES = new Set(['/XRef', '/ObjStm', '/Metadata']);

function num(ctx: PDFContext, v: PDFObject | undefined, fallback: number): number {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  return o instanceof PDFNumber ? o.asNumber() : fallback;
}

function names(ctx: PDFContext, v: PDFObject | undefined): string[] {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  if (o instanceof PDFName) return [o.decodeText()];
  if (o instanceof PDFArray)
    return o.asArray().map((x) => {
      const n = x instanceof PDFRef ? ctx.lookup(x) : x;
      return n instanceof PDFName ? n.decodeText() : '?';
    });
  return [];
}

/** Colour components of a colour space we can keep as is: 1 or 3 (or 4 for CMYK, which is skipped). */
function components(ctx: PDFContext, v: PDFObject | undefined): number {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  if (o instanceof PDFName) {
    const n = o.decodeText();
    return n === 'DeviceGray' ? 1 : n === 'DeviceRGB' ? 3 : n === 'DeviceCMYK' ? 4 : 0;
  }
  if (o instanceof PDFArray && o.size() >= 2) {
    const kind = o.lookup(0);
    const k = kind instanceof PDFName ? kind.decodeText() : '';
    if (k === 'CalGray') return 1;
    if (k === 'CalRGB') return 3;
    if (k === 'ICCBased') {
      const s = o.lookup(1);
      return s instanceof PDFStream ? num(ctx, s.dict.get(N.N), 0) : 0;
    }
  }
  return 0;
}

const isImage = (o: PDFObject | undefined): o is PDFRawStream =>
  o instanceof PDFRawStream && o.dict.get(N.Subtype) === N.Image;

/** Drops objects nothing reachable from the document points to, such as pages removed before saving. */
export function dropUnreachable(ctx: PDFContext): number {
  const seen = new Set<string>();
  const stack: PDFObject[] = [];
  const t = ctx.trailerInfo;
  for (const root of [t.Root, t.Info, t.Encrypt, t.ID]) if (root) stack.push(root);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      const k = o.toString();
      if (seen.has(k)) continue;
      seen.add(k);
      const target = ctx.lookup(o);
      if (target) stack.push(target);
    } else if (o instanceof PDFDict) stack.push(...o.values());
    else if (o instanceof PDFArray) stack.push(...o.asArray());
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
  let dropped = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.toString()) && ctx.delete(ref)) dropped++;
  }
  return dropped;
}

/** The long side (in points) of the largest page that shows each image, through forms too. */
function pagesShowingImages(doc: PDFDocument): Map<string, number> {
  const ctx = doc.context;
  const largest = new Map<string, number>();
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const long = Math.max(width, height);
    const seenForms = new Set<string>();
    const walk = (res: PDFDict | undefined): void => {
      const xobjects = res?.lookupMaybe(N.XObject, PDFDict);
      if (!xobjects) return;
      for (const v of xobjects.values()) {
        if (!(v instanceof PDFRef)) continue;
        const k = v.toString();
        const o = ctx.lookup(v);
        if (isImage(o)) largest.set(k, Math.max(largest.get(k) ?? 0, long));
        else if (o instanceof PDFStream && o.dict.get(N.Subtype) === N.Form && !seenForms.has(k)) {
          seenForms.add(k);
          walk(o.dict.lookupMaybe(N.Resources, PDFDict));
        }
      }
    };
    walk(page.node.Resources());
  }
  return largest;
}

function factsOf(ctx: PDFContext, s: PDFRawStream, softMasks: Set<string>, ref: PDFRef): ImageFacts {
  const d = s.dict;
  const imageMask = d.get(N.ImageMask);
  const mask = d.get(N.Mask);
  const maskObj = mask instanceof PDFRef ? ctx.lookup(mask) : mask;
  return {
    width: num(ctx, d.get(N.Width), 0),
    height: num(ctx, d.get(N.Height), 0),
    bitsPerComponent: num(ctx, d.get(N.BitsPerComponent), 0),
    filters: names(ctx, d.get(N.Filter)),
    components: components(ctx, d.get(N.ColorSpace)),
    imageMask: imageMask instanceof PDFBool && imageMask.asBoolean(),
    hasDecode: d.has(N.Decode),
    colorKeyMask: maskObj instanceof PDFArray,
    isSoftMask: softMasks.has(ref.toString()),
    size: s.contents.length,
  };
}

/** Inflates a Flate stream; some writers leave out the zlib checksum, which raw inflate still reads. */
function inflate(data: Uint8Array): Uint8Array {
  try {
    return unzlibSync(data);
  } catch (err) {
    if (data.length > 2) return inflateSync(data.subarray(2));
    throw err;
  }
}

function pixelsOf(ctx: PDFContext, s: PDFRawStream, w: number, h: number, colors: 1 | 3): Pixels {
  const flate = names(ctx, s.dict.get(N.Filter))[0] === 'FlateDecode';
  let px = flate ? inflate(s.contents) : s.contents;
  const parms = flate ? s.dict.lookupMaybe(N.DecodeParms, PDFDict) : undefined;
  const predictor = parms ? num(ctx, parms.get(N.Predictor), 1) : 1;
  if (predictor > 1) {
    if (num(ctx, parms!.get(N.Colors), 1) !== colors || num(ctx, parms!.get(N.Columns), 1) !== w)
      throw new Error('Predictor settings do not match the image');
    px = predictor >= 10 ? undoPngPredictor(px, w, h, colors) : undoTiffPredictor(px.slice(), w, h, colors);
  }
  return { data: toRgba(px, w, h, colors), width: w, height: h };
}

/** Same dictionary (colour space, soft mask, intent…) with the JPEG's own size and filter. */
function jpegStream(ctx: PDFContext, old: PDFDict, jpeg: Uint8Array, w: number, h: number): PDFRawStream {
  const dict = PDFDict.withContext(ctx);
  for (const [k, v] of old.entries()) {
    if ([N.Filter, N.DecodeParms, N.Length, N.DL, N.Width, N.Height, N.BitsPerComponent].includes(k))
      continue;
    dict.set(k, v);
  }
  dict.set(N.Filter, N.DCTDecode);
  dict.set(N.Width, PDFNumber.of(w));
  dict.set(N.Height, PDFNumber.of(h));
  dict.set(N.BitsPerComponent, PDFNumber.of(8));
  return PDFRawStream.of(dict, jpeg);
}

/** Packs streams stored without compression (some writers leave page content unpacked). Lossless. */
function packStreams(ctx: PDFContext): void {
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream) || o.dict.has(N.Filter) || o.contents.length < STREAM_PACK_MIN) continue;
    const type = o.dict.get(N.Type);
    if (type instanceof PDFName && SKIP_PACK_TYPES.has(type.toString())) continue;
    const packed = zlibSync(o.contents, { level: 6 });
    if (packed.length >= o.contents.length * KEEP_RATIO) continue;
    const dict = PDFDict.withContext(ctx);
    for (const [k, v] of o.dict.entries()) if (k !== N.Length && k !== N.DecodeParms) dict.set(k, v);
    dict.set(N.Filter, N.FlateDecode);
    ctx.assign(ref, PDFRawStream.of(dict, packed));
  }
}

async function redoImage(
  ctx: PDFContext,
  ref: PDFRef,
  s: PDFRawStream,
  plan: { source: 'jpeg' | 'pixels'; components: 1 | 3 },
  facts: ImageFacts,
  pageLong: number,
  opts: LevelSettings,
  codec: Codec,
): Promise<boolean> {
  let img: Pixels;
  if (plan.source === 'jpeg') {
    // The stated colour space must agree with the JPEG, or a gray scan could come back as colour.
    if (jpegComponents(s.contents) !== plan.components) return false;
    img = await codec.decodeJpeg(s.contents);
    if (img.width !== facts.width || img.height !== facts.height) return false;
  } else img = pixelsOf(ctx, s, facts.width, facts.height, plan.components);
  const [w, h] = targetPixels(img.width, img.height, pageLong, opts.dpi);
  if (w < img.width || h < img.height) img = await codec.resize(img, w, h);
  const jpeg = await codec.encodeJpeg(img, opts.quality, plan.components === 1);
  if (jpegComponents(jpeg) !== plan.components) return false;
  if (jpeg.length >= s.contents.length * KEEP_RATIO) return false;
  ctx.assign(ref, jpegStream(ctx, s.dict, jpeg, img.width, img.height));
  return true;
}

export class LockedPdfError extends Error {
  constructor() {
    super('This PDF is protected by a password, so it cannot be compressed');
  }
}

export async function compressPdf(
  bytes: Uint8Array,
  opts: CompressOptions,
  codec: Codec,
): Promise<CompressOutput> {
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
    parseSpeed: ParseSpeeds.Fastest,
  });
  if (doc.isEncrypted) throw new LockedPdfError();
  const ctx = doc.context;
  dropUnreachable(ctx);

  const images: [PDFRef, PDFRawStream][] = [];
  const softMasks = new Set<string>();
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!isImage(o)) continue;
    images.push([ref, o]);
    const sm = o.dict.get(N.SMask);
    if (sm instanceof PDFRef) softMasks.add(sm.toString());
  }
  const shownOn = pagesShowingImages(doc);

  const stats: CompressStats = { images: images.length, candidates: 0, replaced: 0 };
  const work = images
    .map(([ref, s]) => ({ ref, s, facts: factsOf(ctx, s, softMasks, ref) }))
    .map((x) => ({ ...x, plan: planImage(x.facts) }));
  const todo = work.filter((x) => x.plan.redo);
  stats.candidates = todo.length;
  let done = 0;
  opts.onImage?.(0, todo.length);
  for (const { ref, s, facts, plan } of todo) {
    if (!plan.redo) continue;
    try {
      const long = shownOn.get(ref.toString()) ?? DEFAULT_PAGE_LONG;
      if (await redoImage(ctx, ref, s, plan, facts, long, opts, codec)) stats.replaced++;
    } catch (err) {
      // One damaged image must not stop the rest; it is kept as it was.
      console.warn(`Image ${ref.toString()} was kept as it was:`, err);
    }
    opts.onImage?.(++done, todo.length);
  }

  packStreams(ctx);
  const out = await doc.save({ useObjectStreams: true, objectsPerTick: Infinity });
  return { bytes: out, stats };
}
