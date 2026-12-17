import { describe, expect, it } from 'vitest';
import {
  findExifBlock,
  formatExposure,
  formatTaken,
  parseTiffExif,
  readExif,
} from '../../src/imageview/exif';
import { SAMPLE_EXIF, buildTiff, withExif } from '../support/exif';

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, 0, 0xff, 0xda, 0, 2, 0xff, 0xd9]);

describe('parseTiffExif', () => {
  for (const bigEndian of [false, true]) {
    it(`reads camera, exposure and GPS (${bigEndian ? 'big' : 'little'}-endian)`, () => {
      const info = parseTiffExif(buildTiff({ ...SAMPLE_EXIF, bigEndian }));
      expect(info).toMatchObject({
        make: 'Canon',
        model: 'Canon EOS R6',
        orientation: 1,
        exposure: 1 / 250,
        fNumber: 2.8,
        iso: 400,
        taken: '2026:12:17 14:05:09',
        focalLength: 50,
        lens: 'RF50mm F1.8 STM',
      });
      expect(info!.gps!.lat).toBeCloseTo(27 + 42 / 60 + 20.4 / 3600, 6);
      expect(info!.gps!.lon).toBeCloseTo(85 + 18 / 60 + 36 / 3600, 6);
    });
  }

  it('makes southern and western coordinates negative', () => {
    const info = parseTiffExif(
      buildTiff({
        ifd0: [],
        gps: [
          { tag: 1, type: 2, value: 'S' },
          {
            tag: 2,
            type: 5,
            value: [
              [33, 1],
              [52, 1],
              [0, 1],
            ],
          },
          { tag: 3, type: 2, value: 'W' },
          {
            tag: 4,
            type: 5,
            value: [
              [70, 1],
              [30, 1],
              [0, 1],
            ],
          },
        ],
      }),
    );
    expect(info!.gps!.lat).toBeCloseTo(-33.8667, 3);
    expect(info!.gps!.lon).toBeCloseTo(-70.5, 3);
  });

  it('survives hostile data: bad offsets, loops, zero denominators, control characters', () => {
    const tiff = buildTiff({
      ifd0: [
        { tag: 0x010f, type: 2, value: 'Ev\u0007il\u001b[31m' },
        { tag: 0x8769, type: 4, value: 8 }, // points back at IFD0 itself
        { tag: 0x8825, type: 4, value: 999_999 }, // past the end
      ],
    });
    const info = parseTiffExif(tiff);
    expect(info?.make).toBe('Evil[31m');
    expect(info?.gps).toBeUndefined();

    const zero = parseTiffExif(buildTiff({ ifd0: [], exif: [{ tag: 0x829a, type: 5, value: [[1, 0]] }] }));
    expect(zero?.exposure).toBeUndefined();

    // Truncated anywhere: never throws.
    for (let n = 0; n < tiff.length; n += 3) expect(() => parseTiffExif(tiff.subarray(0, n))).not.toThrow();
    expect(parseTiffExif(Uint8Array.from([0x49, 0x49, 0x2b, 0]))).toBeNull();
  });
});

describe('findExifBlock', () => {
  it('finds EXIF in a JPEG APP1 segment', () => {
    const tiff = buildTiff(SAMPLE_EXIF);
    expect(findExifBlock(withExif(JPEG, tiff))).toEqual(tiff);
    expect(readExif(withExif(JPEG, tiff))?.model).toBe('Canon EOS R6');
    expect(findExifBlock(JPEG)).toBeNull();
  });

  it('finds EXIF in PNG eXIf and WebP EXIF chunks', () => {
    const tiff = buildTiff(SAMPLE_EXIF);
    const be32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
    const png = Uint8Array.from([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      ...be32(tiff.length),
      ...[...'eXIf'].map((c) => c.charCodeAt(0)),
      ...tiff,
      0,
      0,
      0,
      0,
    ]);
    expect(findExifBlock(png)).toEqual(tiff);
    const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
    const webp = Uint8Array.from([
      ...ascii('RIFF'),
      0,
      0,
      0,
      0,
      ...ascii('WEBP'),
      ...ascii('VP8 '),
      ...le32(1),
      0,
      0,
      ...ascii('EXIF'),
      ...le32(tiff.length),
      ...tiff,
    ]);
    expect(findExifBlock(webp)).toEqual(tiff);
  });

  it('stops at malformed JPEG segments', () => {
    expect(findExifBlock(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 1]))).toBeNull();
    expect(findExifBlock(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x45]))).toBeNull();
  });
});

describe('formatting', () => {
  it('formats exposure and dates', () => {
    expect(formatExposure(1 / 250)).toBe('1/250 s');
    expect(formatExposure(2)).toBe('2 s');
    expect(formatExposure(0)).toBe('');
    expect(formatTaken('2026:12:17 14:05:09')).toBe('2026-12-17 14:05');
    expect(formatTaken('yesterday')).toBe('yesterday');
  });
});
