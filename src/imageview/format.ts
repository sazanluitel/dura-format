/** What a file's first bytes say it is; the name and the browser's type are not trusted. */
export interface ImageKind {
  mime: string;
  /** Shown to the user, e.g. "JPEG". */
  label: string;
  /** False for formats browsers cannot draw (TIFF, HEIC): the viewer says so instead of failing. */
  shows: boolean;
}

/** Extensions offered in pickers and accepted from "Open with" and drops. */
export const IMAGE_EXTENSIONS = [
  'jpg',
  'jpeg',
  'jfif',
  'png',
  'apng',
  'gif',
  'webp',
  'bmp',
  'avif',
  'svg',
  'ico',
  'tif',
  'tiff',
  'heic',
  'heif',
] as const;

const EXT_RE = new RegExp(`\\.(${IMAGE_EXTENSIONS.join('|')})$`, 'i');

export const isImageName = (name: string): boolean => EXT_RE.test(name);
export const isPdfName = (name: string): boolean => /\.pdf$/i.test(name);

const ascii = (b: Uint8Array, at: number, len: number): string =>
  at + len <= b.length ? String.fromCharCode(...b.subarray(at, at + len)) : '';

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** PDF readers accept junk before the header, so look for it in the first kilobyte. */
export function isPdfBytes(b: Uint8Array): boolean {
  const head = ascii(b, 0, Math.min(1024, b.length));
  return head.includes('%PDF-');
}

/** ISO base media files (AVIF, HEIC) name their brands in the leading "ftyp" box. */
function ftypBrands(b: Uint8Array): string[] {
  if (ascii(b, 4, 4) !== 'ftyp') return [];
  const size = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  const end = Math.min(b.length, size >= 16 ? size : 16, 256);
  const brands = [ascii(b, 8, 4)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(ascii(b, at, 4));
  return brands;
}

function looksLikeSvg(b: Uint8Array): boolean {
  let text = new TextDecoder('utf-8', { fatal: false }).decode(b.subarray(0, 4096));
  text = text.replace(/^\uFEFF/, '').trimStart();
  if (!/^<(\?xml|svg|!--|!DOCTYPE svg)/i.test(text)) return false;
  return /<svg[\s>]/i.test(text);
}

export function sniffImage(b: Uint8Array): ImageKind | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', label: 'JPEG', shows: true };
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mime: 'image/png', label: 'PNG', shows: true };
  const six = ascii(b, 0, 6);
  if (six === 'GIF87a' || six === 'GIF89a') return { mime: 'image/gif', label: 'GIF', shows: true };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP')
    return { mime: 'image/webp', label: 'WebP', shows: true };
  if (ascii(b, 0, 2) === 'BM' && b.length > 26) return { mime: 'image/bmp', label: 'BMP', shows: true };
  if (startsWith(b, [0, 0, 1, 0]) && b.length > 6) return { mime: 'image/x-icon', label: 'ICO', shows: true };
  if (startsWith(b, [0x49, 0x49, 0x2a, 0]) || startsWith(b, [0x4d, 0x4d, 0, 0x2a]))
    return { mime: 'image/tiff', label: 'TIFF', shows: false };
  const brands = ftypBrands(b);
  if (brands.some((x) => x === 'avif' || x === 'avis'))
    return { mime: 'image/avif', label: 'AVIF', shows: true };
  if (brands.some((x) => ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].includes(x)))
    return { mime: 'image/heic', label: 'HEIC', shows: false };
  if (looksLikeSvg(b)) return { mime: 'image/svg+xml', label: 'SVG', shows: true };
  return null;
}

export type FileKind = 'pdf' | 'image';

/** Decides by content first; the extension only decides when the content says nothing. */
export function classify(name: string, head: Uint8Array): FileKind | null {
  if (isPdfBytes(head)) return 'pdf';
  if (sniffImage(head)) return 'image';
  if (isPdfName(name)) return 'pdf';
  if (isImageName(name)) return 'image';
  return null;
}
