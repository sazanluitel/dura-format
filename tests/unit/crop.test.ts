import { describe, expect, it } from 'vitest';
import {
  aspectRatio,
  centredRect,
  clampRect,
  cropPixels,
  dragRect,
  flipRect,
  isFull,
  nudgeRect,
  turnRect,
  type CropRect,
} from '../../src/imagetools/crop';

const close = (r: CropRect, e: CropRect) => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(r[k]).toBeCloseTo(e[k], 6);
};

describe('crop', () => {
  it('knows aspect ratios', () => {
    expect(aspectRatio('free', 400, 300)).toBeNull();
    expect(aspectRatio('original', 400, 300)).toBeCloseTo(4 / 3);
    expect(aspectRatio('16:9', 1, 1)).toBeCloseTo(16 / 9);
  });

  it('turns and flips with the picture', () => {
    const r = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    close(turnRect(r, 1), { x: 0.4, y: 0.1, w: 0.4, h: 0.3 });
    close(turnRect(turnRect(r, 1), -1), r);
    close(turnRect(turnRect(turnRect(turnRect(r, 1), 1), 1), 1), r);
    close(flipRect(r, 'x'), { x: 0.6, y: 0.2, w: 0.3, h: 0.4 });
    close(flipRect(r, 'y'), { x: 0.1, y: 0.4, w: 0.3, h: 0.4 });
  });

  it('turns into whole pixels inside the picture', () => {
    expect(cropPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, 400, 300)).toEqual({
      x: 100,
      y: 150,
      w: 200,
      h: 150,
    });
    expect(cropPixels({ x: 0.999, y: 0, w: 0.0001, h: 1 }, 10, 10)).toEqual({ x: 9, y: 0, w: 1, h: 10 });
    expect(cropPixels({ x: 0.5, y: 0.5, w: 0.9, h: 0.9 }, 10, 10)).toEqual({ x: 5, y: 5, w: 5, h: 5 });
  });

  it('centres the largest box of a shape', () => {
    // 1:1 on a 400 x 200 picture: 200 x 200 in the middle.
    close(centredRect(1, 400, 200), { x: 0.25, y: 0, w: 0.5, h: 1 });
    close(centredRect(4, 400, 200), { x: 0, y: 0.25, w: 1, h: 0.5 });
    close(centredRect(null, 400, 200), { x: 0, y: 0, w: 1, h: 1 });
  });

  it('drags edges and corners freely, never past the picture or below the minimum', () => {
    const full = { x: 0, y: 0, w: 1, h: 1 };
    close(dragRect(full, 'se', -0.5, -0.25, null, 400, 400), { x: 0, y: 0, w: 0.5, h: 0.75 });
    close(dragRect(full, 'w', 0.2, 0.3, null, 400, 400), { x: 0.2, y: 0, w: 0.8, h: 1 });
    const tiny = dragRect(full, 'e', -5, 0, null, 400, 400);
    expect(tiny.w).toBeCloseTo(8 / 400);
    const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    close(dragRect(r, 'move', 0.9, -0.9, null, 400, 400), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });

  it('keeps a fixed shape in pixels while dragging', () => {
    const r = { x: 0.25, y: 0, w: 0.5, h: 1 };
    // 1:1 on a 400 x 200 picture, corner dragged in: still square in pixels, anchored at the top left.
    const d = dragRect(r, 'se', -0.25, -0.1, 1, 400, 200);
    expect(d.x).toBeCloseTo(0.25);
    expect(d.y).toBeCloseTo(0);
    expect(d.w * 400).toBeCloseTo(d.h * 200);
    // Dragged out past the edge: it stops at the picture.
    const big = dragRect(r, 'se', 1, 1, 1, 400, 200);
    expect(big.x + big.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(big.y + big.h).toBeLessThanOrEqual(1 + 1e-9);
    expect(big.w * 400).toBeCloseTo(big.h * 200);
  });

  it('nudges and clamps', () => {
    close(nudgeRect({ x: 0.9, y: 0, w: 0.2, h: 0.5 }, 0.5, -1), { x: 0.8, y: 0, w: 0.2, h: 0.5 });
    close(clampRect({ x: -1, y: 2, w: 3, h: 0 }), { x: 0, y: 0.99, w: 1, h: 0.01 });
    expect(isFull(null)).toBe(true);
    expect(isFull({ x: 0, y: 0, w: 1, h: 1 })).toBe(true);
    expect(isFull({ x: 0.1, y: 0, w: 0.9, h: 1 })).toBe(false);
  });
});
