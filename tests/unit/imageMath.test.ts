import { describe, expect, it } from 'vitest';
import {
  exportScale,
  imagePageSize,
  jpegOrientation,
  mimeFor,
  pageImageFileName,
  pdfNameForImage,
  sniffImage,
} from '../../src/convert/imageMath';

/** A minimal JPEG header with an EXIF block holding only the orientation tag. */
function jpegWithOrientation(orientation: number, little: boolean): Uint8Array {
  const tiff: number[] = [];
  const u16 = (v: number) => (little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v: number) =>
    little
      ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]
      : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  tiff.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  tiff.push(...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0));
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = exif.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...exif, 0xff, 0xda, 0, 2]);
}

describe('sniffImage', () => {
  it('recognises JPEG and PNG by their first bytes', () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
    expect(sniffImage(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe('other');
    expect(sniffImage(new Uint8Array([]))).toBe('other');
  });
});

describe('jpegOrientation', () => {
  it('reads the orientation in both byte orders', () => {
    expect(jpegOrientation(jpegWithOrientation(6, true))).toBe(6);
    expect(jpegOrientation(jpegWithOrientation(3, false))).toBe(3);
    expect(jpegOrientation(jpegWithOrientation(1, true))).toBe(1);
  });

  it('treats missing, invalid or cut-off data as upright', () => {
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBe(1);
    expect(jpegOrientation(jpegWithOrientation(9, true))).toBe(1);
    expect(jpegOrientation(jpegWithOrientation(6, true).slice(0, 20))).toBe(1);
    expect(jpegOrientation(new Uint8Array([1, 2, 3]))).toBe(1);
  });
});

describe('imagePageSize', () => {
  it('keeps small images at their screen size (96 dpi)', () => {
    expect(imagePageSize(120, 120)).toEqual({ w: 90, h: 90 });
    expect(imagePageSize(200, 100)).toEqual({ w: 150, h: 75 });
  });

  it('shrinks large photos to fit A4 in their own orientation', () => {
    // 3:4 is wider than A4, so the width is what limits it.
    const portrait = imagePageSize(3000, 4000);
    expect(portrait.w).toBeCloseTo(595.28, 1);
    expect(portrait.w / portrait.h).toBeCloseTo(0.75, 3);
    const landscape = imagePageSize(4000, 3000);
    expect(landscape.h).toBeCloseTo(595.28, 1);
    expect(landscape.w).toBeLessThanOrEqual(841.89);
    // A tall, narrow scan is limited by the height.
    expect(imagePageSize(1000, 4000).h).toBeCloseTo(841.89, 1);
  });

  it('refuses images without a size', () => {
    expect(() => imagePageSize(0, 10)).toThrow(RangeError);
    expect(() => imagePageSize(NaN, 10)).toThrow(RangeError);
  });
});

describe('exportScale', () => {
  it('uses the requested dpi for normal pages', () => {
    expect(exportScale(595, 842)).toBeCloseTo(200 / 72);
  });

  it('caps very large pages to a safe canvas size', () => {
    const k = exportScale(5000, 5000);
    expect(5000 * k).toBeLessThanOrEqual(10000);
    expect(5000 * k * 5000 * k).toBeLessThanOrEqual(40_000_001);
  });
});

describe('file names', () => {
  it('names page images and PDFs made from images', () => {
    expect(pageImageFileName('report.pdf', 3, 'jpg')).toBe('report-page-3.jpg');
    expect(pdfNameForImage('scan 1.jpeg')).toBe('scan 1.pdf');
    expect(pdfNameForImage('photo')).toBe('photo.pdf');
  });

  it('gives the download type from the extension', () => {
    expect(mimeFor('a.JPG')).toBe('image/jpeg');
    expect(mimeFor('a.png')).toBe('image/png');
    expect(mimeFor('a.pdf')).toBe('application/pdf');
    expect(mimeFor('a')).toBe('application/octet-stream');
  });
});
