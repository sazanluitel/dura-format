import { describe, expect, it } from 'vitest';
import { stripMetadata } from '../../src/imagetools/strip';
import { readExif } from '../../src/imageview/exif';
import { SAMPLE_EXIF, buildTiff, withExif } from '../support/exif';

const SOS_AND_DATA = [0xff, 0xda, 0, 4, 1, 2, 9, 9, 9, 0xff, 0xd9];
const JPEG = Uint8Array.from([
  0xff,
  0xd8,
  0xff,
  0xe0,
  0,
  6,
  0x4a,
  0x46,
  0x49,
  0x46, // APP0 JFIF (kept)
  0xff,
  0xfe,
  0,
  5,
  0x68,
  0x69,
  0x21, // COM "hi!"
  0xff,
  0xee,
  0,
  4,
  0xad,
  0x0b, // APP14 Adobe (kept)
  0xff,
  0xdb,
  0,
  4,
  7,
  7, // DQT (kept)
  ...SOS_AND_DATA,
]);

describe('stripMetadata: JPEG', () => {
  it('removes EXIF, GPS and comments and keeps the picture bytes', () => {
    const src = withExif(JPEG, buildTiff(SAMPLE_EXIF));
    expect(readExif(src)?.gps).toBeDefined();
    const out = stripMetadata(src)!;
    expect(readExif(out.bytes)).toBeNull();
    expect(out.removed).toEqual(expect.arrayContaining(['camera details and location (EXIF)', 'comments']));
    // Image data after the start of scan is untouched.
    expect([...out.bytes.subarray(out.bytes.length - SOS_AND_DATA.length)]).toEqual(SOS_AND_DATA);
    expect([...out.bytes]).toEqual([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0,
      6,
      0x4a,
      0x46,
      0x49,
      0x46,
      0xff,
      0xee,
      0,
      4,
      0xad,
      0x0b,
      0xff,
      0xdb,
      0,
      4,
      7,
      7,
      ...SOS_AND_DATA,
    ]);
  });

  it('keeps the rotation of a phone photo', () => {
    const tiff = buildTiff({
      ...SAMPLE_EXIF,
      ifd0: [{ tag: 0x0112, type: 3, value: 6 }, ...SAMPLE_EXIF.ifd0.slice(0, 2)],
    });
    const out = stripMetadata(withExif(JPEG, tiff))!;
    expect(readExif(out.bytes)).toEqual({ orientation: 6 });
  });

  it('refuses a damaged file instead of writing a broken one', () => {
    expect(() => stripMetadata(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x40, 0]))).toThrow(/damaged/);
  });
});

const be32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const chunk = (type: string, data: number[]) => [...be32(data.length), ...ascii(type), ...data, 0, 0, 0, 0];

describe('stripMetadata: PNG and WebP', () => {
  it('drops PNG text, time and EXIF chunks', () => {
    const tiff = [...buildTiff(SAMPLE_EXIF)];
    const png = Uint8Array.from([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      ...chunk('IHDR', new Array(13).fill(1)),
      ...chunk('tEXt', ascii('Author\0Me')),
      ...chunk('eXIf', tiff),
      ...chunk('tIME', [7, 234, 12, 17, 0, 0, 0]),
      ...chunk('IDAT', [1, 2, 3]),
      ...chunk('IEND', []),
    ]);
    const out = stripMetadata(png)!;
    const text = String.fromCharCode(...out.bytes);
    expect(text).toContain('IHDR');
    expect(text).toContain('IDAT');
    expect(text).not.toContain('tEXt');
    expect(text).not.toContain('eXIf');
    expect(text).not.toContain('tIME');
    expect(out.removed).toHaveLength(3);
  });

  it('drops WebP EXIF and XMP and clears their flags', () => {
    const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
    const tiff = [...buildTiff(SAMPLE_EXIF)];
    const pad = (d: number[]) => (d.length & 1 ? [...d, 0] : d);
    const body = [
      ...ascii('WEBP'),
      ...ascii('VP8X'),
      ...le32(10),
      0x0c,
      0,
      0,
      0,
      1,
      0,
      0,
      1,
      0,
      0,
      ...ascii('VP8 '),
      ...le32(3),
      9,
      9,
      9,
      0,
      ...ascii('EXIF'),
      ...le32(tiff.length),
      ...pad(tiff),
      ...ascii('XMP '),
      ...le32(3),
      1,
      2,
      3,
      0,
    ];
    const webp = Uint8Array.from([...ascii('RIFF'), ...le32(body.length), ...body]);
    const out = stripMetadata(webp)!;
    expect(String.fromCharCode(...out.bytes)).not.toMatch(/EXIF|XMP/);
    expect(out.bytes[20]! & 0x0c).toBe(0);
    expect(new DataView(out.bytes.buffer).getUint32(4, true)).toBe(out.bytes.length - 8);
    expect(readExif(out.bytes)).toBeNull();
  });

  it('leaves other formats to re-encoding', () => {
    expect(stripMetadata(Uint8Array.from(ascii('GIF89a')))).toBeNull();
  });
});
