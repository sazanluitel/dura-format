import { describe, expect, it } from 'vitest';
import {
  defaultAssetSize,
  displayToUser,
  fromDisplayUnit,
  imageDrawParams,
  mmToPt,
  normalizeAngle,
  resizeFromCorner,
  rotateBoxWithPage,
  rotatePointCW,
  snapLine,
  snapRotation,
  toDisplayUnit,
  type CropBox,
} from '../../src/geometry';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('units', () => {
  it('converts mm to points', () => {
    close(mmToPt(25.4), 72);
    close(mmToPt(40), 113.385826);
  });
  it('shows mm with 1 decimal and cm with 2', () => {
    expect(toDisplayUnit(40, 'mm')).toBe(40);
    expect(toDisplayUnit(12.345, 'mm')).toBe(12.3);
    expect(toDisplayUnit(40, 'cm')).toBe(4);
    expect(toDisplayUnit(12.345, 'cm')).toBe(1.23);
  });
  it('reads values typed in cm back as mm', () => {
    expect(fromDisplayUnit(4, 'cm')).toBe(40);
    expect(fromDisplayUnit(4, 'mm')).toBe(4);
  });
  it('gives new images 40 mm on the long side', () => {
    expect(defaultAssetSize(2)).toEqual({ w: 40, h: 20 });
    expect(defaultAssetSize(0.5)).toEqual({ w: 20, h: 40 });
    expect(defaultAssetSize(1)).toEqual({ w: 40, h: 40 });
  });
});

describe('angles', () => {
  it('normalises to [-180, 180)', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(190)).toBe(-170);
    expect(normalizeAngle(-190)).toBe(170);
    expect(normalizeAngle(180)).toBe(-180);
    expect(normalizeAngle(450)).toBe(90);
  });
  it('snaps the rotate handle to right angles within 3 degrees', () => {
    expect(snapRotation(2.4, false)).toBe(0);
    expect(snapRotation(88, false)).toBe(90);
    expect(snapRotation(268.2, false)).toBe(270);
    expect(snapRotation(45.3, false)).toBe(45.5);
    expect(snapRotation(3.2, false)).toBe(3);
  });
  it('snaps to 15 degree steps with Shift', () => {
    expect(snapRotation(22, true)).toBe(15);
    expect(snapRotation(23, true)).toBe(30);
    expect(snapRotation(2, true)).toBe(0);
  });
  it('snaps lines to 15 degree steps keeping length', () => {
    const [x, y] = snapLine([0, 0], [10, 1]);
    close(x, Math.hypot(10, 1));
    close(y, 0);
    const [x2, y2] = snapLine([0, 0], [10, 9]);
    close(Math.atan2(y2, x2), Math.PI / 4);
  });
});

describe('page rotation', () => {
  it('maps (x, y) to (H - y, x)', () => {
    expect(rotatePointCW(10, 20, 842)).toEqual([822, 10]);
  });
  it('moves an item with the paper and adds 90 degrees', () => {
    const H = 842;
    const b = rotateBoxWithPage({ x: 100, y: 200, w: 40, h: 20, r: 0 }, H);
    // old centre (120, 210) -> (632, 120)
    close(b.x + b.w / 2, H - 210);
    close(b.y + b.h / 2, 120);
    expect(b.r).toBe(90);
    expect(rotateBoxWithPage({ x: 0, y: 0, w: 1, h: 1, r: 120 }, H).r).toBe(-150);
  });
  it('returns to the start after four turns', () => {
    const W = 595;
    const H = 842;
    let b = { x: 100, y: 200, w: 40, h: 20, r: 10 };
    // page height alternates between H and W as the page turns
    for (const h of [H, W, H, W]) b = rotateBoxWithPage(b, h);
    close(b.x, 100);
    close(b.y, 200);
    close(b.r, 10);
  });
});

describe('resize from corner', () => {
  it('keeps the opposite corner fixed when not rotated', () => {
    const r = resizeFromCorner({ x: 10, y: 10, w: 40, h: 20, r: 0 }, 1, 1, 10, 5, false);
    expect(r).toEqual({ x: 10, y: 10, w: 50, h: 25 });
    const l = resizeFromCorner({ x: 10, y: 10, w: 40, h: 20, r: 0 }, -1, -1, -10, -5, false);
    // bottom-right stays at (50, 30)
    expect(l).toEqual({ x: 0, y: 5, w: 50, h: 25 });
  });
  it('keeps the opposite corner fixed when rotated', () => {
    const b = { x: 100, y: 100, w: 40, h: 20, r: 30 };
    const corner = (bx: typeof b, sx: number, sy: number) => {
      const t = (bx.r * Math.PI) / 180;
      const ox = (sx * bx.w) / 2;
      const oy = (sy * bx.h) / 2;
      return [
        bx.x + bx.w / 2 + ox * Math.cos(t) - oy * Math.sin(t),
        bx.y + bx.h / 2 + ox * Math.sin(t) + oy * Math.cos(t),
      ];
    };
    const before = corner(b, -1, -1);
    const n = resizeFromCorner(b, 1, 1, 15, 25, false);
    const after = corner({ ...n, r: b.r }, -1, -1);
    close(after[0]!, before[0]!);
    close(after[1]!, before[1]!);
  });
  it('keeps proportions with Shift and enforces a minimum size', () => {
    const r = resizeFromCorner({ x: 0, y: 0, w: 40, h: 20, r: 0 }, 1, 1, 40, 0, true);
    expect(r.w / r.h).toBeCloseTo(2);
    const tiny = resizeFromCorner({ x: 0, y: 0, w: 40, h: 20, r: 0 }, 1, 1, -100, -100, false);
    expect(tiny.w).toBe(6);
    expect(tiny.h).toBe(6);
  });
});

describe('export geometry', () => {
  const cb: CropBox = { x: 5, y: 7, width: 595, height: 842 };

  it('maps displayed points to user space for each page rotation (AGENT.md 5.3)', () => {
    expect(displayToUser(0, cb, 10, 20)).toEqual([15, 7 + 842 - 20]);
    expect(displayToUser(90, cb, 10, 20)).toEqual([25, 17]);
    expect(displayToUser(180, cb, 10, 20)).toEqual([5 + 595 - 10, 27]);
    expect(displayToUser(270, cb, 10, 20)).toEqual([5 + 595 - 20, 7 + 842 - 10]);
    expect(displayToUser(-90, cb, 10, 20)).toEqual(displayToUser(270, cb, 10, 20));
  });

  const userToDisplay = (R: number, ux: number, uy: number): [number, number] => {
    switch (R) {
      case 90:
        return [uy - cb.y, ux - cb.x];
      case 180:
        return [cb.x + cb.width - ux, uy - cb.y];
      case 270:
        return [cb.y + cb.height - uy, cb.x + cb.width - ux];
      default:
        return [ux - cb.x, cb.y + cb.height - uy];
    }
  };

  // Where pdf-lib puts image-local point (u, v) (v up) for drawImage({x, y, rotate: θ}).
  const placed = (p: ReturnType<typeof imageDrawParams>, u: number, v: number): [number, number] => {
    const t = (p.rotate * Math.PI) / 180;
    return [p.x + u * Math.cos(t) - v * Math.sin(t), p.y + u * Math.sin(t) + v * Math.cos(t)];
  };

  // Where the item's corner appears on screen (CSS rotate is clockwise with y down).
  const screenCorner = (X: number, Y: number, w: number, h: number, r: number, ox: number, oy: number) => {
    const t = (r * Math.PI) / 180;
    return [X + w / 2 + ox * Math.cos(t) - oy * Math.sin(t), Y + h / 2 + ox * Math.sin(t) + oy * Math.cos(t)];
  };

  for (const R of [0, 90, 180, 270]) {
    for (const r of [0, 30, 90, -45, 180]) {
      it(`places every image corner where it is on screen (R=${R}, r=${r})`, () => {
        const X = 120;
        const Y = 200;
        const w = 80;
        const h = 30;
        const p = imageDrawParams(R, cb, X, Y, w, h, r);
        expect(p.width).toBe(w);
        expect(p.height).toBe(h);
        // image-local corners: top-left is (0, h) because v points up
        const corners: [number, number, number, number][] = [
          [0, h, -w / 2, -h / 2],
          [w, h, w / 2, -h / 2],
          [0, 0, -w / 2, h / 2],
          [w, 0, w / 2, h / 2],
        ];
        for (const [u, v, ox, oy] of corners) {
          const [ux, uy] = placed(p, u, v);
          const [dx, dy] = userToDisplay(R, ux, uy);
          const [ex, ey] = screenCorner(X, Y, w, h, r, ox, oy);
          close(dx, ex!, 1e-6);
          close(dy, ey!, 1e-6);
        }
      });
    }
  }
});
