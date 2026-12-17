import { describe, expect, it } from 'vitest';
import {
  editFormat,
  editScale,
  editSize,
  editedFileName,
  isAsStored,
  redrawSize,
} from '../../src/imageedit/editMath';

describe('marked-up image format and name', () => {
  it('keeps JPEG, PNG and WebP, and saves other formats as PNG', () => {
    expect(editFormat('image/jpeg')).toBe('jpeg');
    expect(editFormat('image/webp')).toBe('webp');
    expect(editFormat('image/png')).toBe('png');
    expect(editFormat('image/gif')).toBe('png');
    expect(editFormat('image/svg+xml')).toBe('png');
    expect(editFormat('')).toBe('png');
  });
  it('never reuses the original name', () => {
    expect(editedFileName('IMG 4.JPEG', 'jpeg')).toBe('IMG 4-edited.jpg');
    expect(editedFileName('scan.gif', 'png')).toBe('scan-edited.png');
    expect(editedFileName('फोटो.webp', 'webp')).toBe('फोटो-edited.webp');
    expect(editedFileName('.png', 'png')).toBe('image-edited.png');
  });
});

describe('whether the stored file can be used as it is', () => {
  const plain = { turns: 0, flipX: false, flipY: false, crop: null };
  it('is true only with no turn, flip or crop', () => {
    expect(isAsStored(plain)).toBe(true);
    expect(isAsStored({ ...plain, turns: 4 })).toBe(true);
    expect(isAsStored({ ...plain, turns: -1 })).toBe(false);
    expect(isAsStored({ ...plain, flipY: true })).toBe(false);
    expect(isAsStored({ ...plain, crop: { x: 0, y: 0, w: 1, h: 1 } })).toBe(true);
    expect(isAsStored({ ...plain, crop: { x: 0.1, y: 0, w: 0.9, h: 1 } })).toBe(false);
  });
});

describe('saved image size', () => {
  it('gives the picture its own width', () => {
    expect(editScale(595, 446, 4000) * 595).toBeCloseTo(4000);
  });
  it('stays inside what a canvas can hold', () => {
    const s = editScale(595, 842, 40000);
    expect(595 * s * 842 * s).toBeLessThanOrEqual(50_000_001);
    expect(842 * s).toBeLessThanOrEqual(16384);
  });
  it('saves the exact pixel size even though the page size was rounded', () => {
    // 1600 x 1000 fits A4 landscape as 842 x 526.25 pt.
    expect(editSize(842, 526.25, 1600, 1000)).toEqual({ w: 1600, h: 1000 });
    const big = editSize(842, 595, 40000, 28266);
    expect(big.w * big.h).toBeLessThanOrEqual(50_000_000 * 1.001);
    expect(big.w / big.h).toBeCloseTo(40000 / 28266, 2);
  });
  it('rejects pages or pictures without a size', () => {
    expect(() => editSize(842, 595, 100, 0)).toThrow(RangeError);
    expect(() => editScale(0, 100, 100)).toThrow(RangeError);
    expect(() => editScale(100, 100, Number.NaN)).toThrow(RangeError);
  });
  it('shrinks only very large redraws, keeping the shape', () => {
    expect(redrawSize(4000, 3000)).toEqual({ w: 4000, h: 3000 });
    const big = redrawSize(20000, 10000);
    expect(big.w).toBeLessThanOrEqual(16384);
    expect(big.w / big.h).toBeCloseTo(2, 2);
    expect(() => redrawSize(0, 10)).toThrow(RangeError);
  });
});
