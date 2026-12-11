import { describe, expect, it } from 'vitest';
import { buildIco } from '../../scripts/ico.mjs';

const png = (extra: number[]) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...extra]);

describe('buildIco', () => {
  it('writes a directory entry per image pointing at its PNG bytes', () => {
    const small = png([1, 2]);
    const large = png([3, 4, 5]);
    const ico = buildIco([
      { size: 16, png: small },
      { size: 256, png: large },
    ]);

    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);

    expect(ico.readUInt8(6)).toBe(16);
    expect(ico.readUInt32LE(6 + 8)).toBe(small.length);
    const firstAt = ico.readUInt32LE(6 + 12);
    expect(firstAt).toBe(6 + 32);
    expect([...ico.subarray(firstAt, firstAt + small.length)]).toEqual([...small]);

    // 256 is stored as 0 because the size field is a single byte.
    expect(ico.readUInt8(22)).toBe(0);
    expect(ico.readUInt8(23)).toBe(0);
    expect(ico.readUInt16LE(22 + 6)).toBe(32);
    const secondAt = ico.readUInt32LE(22 + 12);
    expect(secondAt).toBe(firstAt + small.length);
    expect(ico.length).toBe(secondAt + large.length);
  });

  it('rejects empty lists, bad sizes, duplicates and non-PNG data', () => {
    expect(() => buildIco([])).toThrow(/at least one/);
    expect(() => buildIco([{ size: 300, png: png([0]) }])).toThrow(/invalid icon size/);
    expect(() => buildIco([{ size: 0, png: png([0]) }])).toThrow(/invalid icon size/);
    expect(() =>
      buildIco([
        { size: 32, png: png([0]) },
        { size: 32, png: png([0]) },
      ]),
    ).toThrow(/duplicate/);
    expect(() => buildIco([{ size: 32, png: Uint8Array.from([1, 2, 3]) }])).toThrow(/not a PNG/);
  });
});
