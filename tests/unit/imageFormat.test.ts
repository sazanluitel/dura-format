import { describe, expect, it } from 'vitest';
import { classify, isImageName, sniffImage } from '../../src/imageview/format';

const bytes = (...parts: (string | number[])[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p)));

describe('sniffImage', () => {
  it('recognises formats by content, not by name', () => {
    expect(sniffImage(bytes([0xff, 0xd8, 0xff, 0xe0]))?.label).toBe('JPEG');
    expect(sniffImage(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]))?.label).toBe('PNG');
    expect(sniffImage(bytes('GIF89a'))?.label).toBe('GIF');
    expect(sniffImage(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '))?.label).toBe('WebP');
    expect(sniffImage(bytes('BM', new Array(30).fill(0)))?.label).toBe('BMP');
    expect(sniffImage(bytes([0, 0, 0, 0x1c], 'ftypavif', [0, 0, 0, 0], 'avifmif1miaf'))?.label).toBe('AVIF');
  });

  it('marks formats browsers cannot draw', () => {
    expect(sniffImage(bytes('II', [0x2a, 0], [8, 0, 0, 0]))).toMatchObject({ label: 'TIFF', shows: false });
    expect(sniffImage(bytes([0, 0, 0, 0x18], 'ftypheic', [0, 0, 0, 0], 'mif1heic'))).toMatchObject({
      label: 'HEIC',
      shows: false,
    });
  });

  it('accepts SVG text with a prolog, and refuses other XML or HTML', () => {
    expect(
      sniffImage(bytes('\uFEFF<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">'))?.mime,
    ).toBe('image/svg+xml');
    expect(sniffImage(bytes('  <svg width="10" height="10"></svg>'))?.label).toBe('SVG');
    expect(sniffImage(bytes('<?xml version="1.0"?><note/>'))).toBeNull();
    expect(sniffImage(bytes('<html><svg></svg></html>'))).toBeNull();
  });

  it('returns null for empty or unknown data', () => {
    expect(sniffImage(new Uint8Array())).toBeNull();
    expect(sniffImage(bytes('hello'))).toBeNull();
  });
});

describe('classify', () => {
  it('trusts content over the extension', () => {
    expect(classify('photo.pdf', bytes([0xff, 0xd8, 0xff]))).toBe('image');
    expect(classify('scan.jpg', bytes('%PDF-1.7'))).toBe('pdf');
    expect(classify('junk-before.pdf', bytes('xxxx%PDF-1.4'))).toBe('pdf');
  });

  it('falls back to the extension, and rejects the rest', () => {
    expect(classify('broken.pdf', bytes('????'))).toBe('pdf');
    expect(classify('broken.heic', bytes('????'))).toBe('image');
    expect(classify('notes.txt', bytes('hello'))).toBeNull();
  });

  it('knows image names', () => {
    expect(isImageName('A.JPEG')).toBe(true);
    expect(isImageName('a.svg')).toBe(true);
    expect(isImageName('a.pdf')).toBe(false);
    expect(isImageName('jpg')).toBe(false);
  });
});
