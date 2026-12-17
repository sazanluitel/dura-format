import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  outputName,
  outputSize,
  parseSettings,
  parseTarget,
  resolveFormat,
  sizeChange,
} from '../../src/imagetools/options';
import { Cancelled, fitToTarget } from '../../src/imagetools/target';

describe('settings', () => {
  it('falls back to defaults for missing or hostile values', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ format: 'exe', quality: 900, target: -5, long: NaN, percent: '50' })).toEqual({
      ...DEFAULT_SETTINGS,
      quality: 100,
      target: 1024,
    });
    expect(parseSettings({ format: 'webp', mode: 'target', target: 150 * 1024 }).format).toBe('webp');
  });

  it('keeps the original format where it can', () => {
    expect(resolveFormat('same', 'image/jpeg')).toBe('jpeg');
    expect(resolveFormat('same', 'image/webp')).toBe('webp');
    expect(resolveFormat('same', 'image/gif')).toBe('png');
    expect(resolveFormat('same', 'image/svg+xml')).toBe('png');
    expect(resolveFormat('avif', 'image/png')).toBe('avif');
  });

  it('names the copy', () => {
    expect(outputName('IMG_0001.JPG', 'jpeg')).toBe('IMG_0001-compressed.jpg');
    expect(outputName('scan.final.png', 'webp')).toBe('scan.final-compressed.webp');
    expect(outputName('.png', 'png')).toBe('image-compressed.png');
  });

  it('resizes without enlarging, keeping the shape', () => {
    const s = { resize: 'long' as const, long: 1920, percent: 50 };
    expect(outputSize(4000, 3000, s)).toEqual([1920, 1440]);
    expect(outputSize(3000, 4000, s)).toEqual([1440, 1920]);
    expect(outputSize(800, 600, s)).toEqual([800, 600]);
    expect(outputSize(801, 3, { ...s, resize: 'percent', percent: 10 })).toEqual([80, 1]);
    expect(outputSize(800, 600, { ...s, resize: 'none' })).toEqual([800, 600]);
  });

  it('reads typed sizes', () => {
    expect(parseTarget('100', 'KB')).toBe(102400);
    expect(parseTarget('1,5', 'MB')).toBe(1572864);
    expect(parseTarget('0.5', 'KB')).toBeNull();
    expect(parseTarget('abc', 'KB')).toBeNull();
    expect(parseTarget('-1', 'KB')).toBeNull();
    expect(parseTarget('5000', 'MB')).toBeNull();
  });

  it('describes the change in size', () => {
    expect(sizeChange(1000, 130)).toBe('\u221287%');
    expect(sizeChange(1000, 1120)).toBe('+12%');
    expect(sizeChange(0, 5)).toBe('');
  });
});

/** A pretend encoder: size grows with quality and with pixel count. */
const model = (base: number) => {
  const calls: [number, number][] = [];
  const encode = async (q: number, scale: number) => {
    calls.push([q, scale]);
    return { size: Math.round(base * scale * scale * (0.2 + (q / 100) ** 2)) };
  };
  return { encode, calls };
};

describe('fitToTarget', () => {
  it('keeps the best quality when it already fits', async () => {
    const m = model(1000);
    const r = await fitToTarget(m.encode, 5000, { lossy: true, longSide: 1000 });
    expect(r).toMatchObject({ quality: 92, scale: 1, fits: true });
    expect(m.calls).toHaveLength(1);
  });

  it('finds the highest quality under the limit', async () => {
    const m = model(100_000);
    const target = 60_000;
    const r = await fitToTarget(m.encode, target, { lossy: true, longSide: 4000 });
    expect(r.fits).toBe(true);
    expect(r.scale).toBe(1);
    expect(r.result.size).toBeLessThanOrEqual(target);
    // One step of quality more would not fit.
    expect((await m.encode(r.quality + 1, 1)).size).toBeGreaterThan(target);
  });

  it('makes the picture smaller when even low quality is too big', async () => {
    const m = model(1_000_000);
    const r = await fitToTarget(m.encode, 50_000, { lossy: true, longSide: 4000 });
    expect(r.fits).toBe(true);
    expect(r.scale).toBeLessThan(1);
    expect(r.result.size).toBeLessThanOrEqual(50_000);
    expect(r.quality).toBeGreaterThanOrEqual(30);
  });

  it('shrinks lossless pictures by size alone', async () => {
    const m = model(1_000_000);
    const r = await fitToTarget(m.encode, 100_000, { lossy: false, longSide: 2000 });
    expect(r.fits).toBe(true);
    expect(r.quality).toBe(100);
    expect(m.calls.every(([q]) => q === 100)).toBe(true);
  });

  it('says so when the limit cannot be reached', async () => {
    const m = model(1_000_000_000);
    const r = await fitToTarget(m.encode, 10, { lossy: true, longSide: 100 });
    expect(r.fits).toBe(false);
    expect(r.result.size).toBeGreaterThan(10);
  });

  it('stops when cancelled', async () => {
    const m = model(1_000_000);
    let n = 0;
    await expect(
      fitToTarget(m.encode, 50_000, { lossy: true, longSide: 4000, cancelled: () => ++n > 2 }),
    ).rejects.toBeInstanceOf(Cancelled);
  });
});
