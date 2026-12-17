import { describe, expect, it } from 'vitest';
import {
  MAX_SCALE,
  clampPan,
  fitScale,
  stepScale,
  wheelFactor,
  wrapIndex,
  zoomAt,
} from '../../src/imageview/viewMath';

describe('fitScale', () => {
  it('shrinks a large image to the stage, minus padding', () => {
    expect(fitScale(4000, 2000, 0, 1048, 1048, 24)).toBeCloseTo(0.25);
  });
  it('uses the rotated size', () => {
    expect(fitScale(4000, 2000, 1, 1048, 1048, 24)).toBeCloseTo(0.25);
    expect(fitScale(2000, 1000, 1, 2048, 548, 24)).toBeCloseTo(0.25);
  });
  it('does not enlarge small images unless asked', () => {
    expect(fitScale(32, 32, 0, 800, 600)).toBe(1);
    expect(fitScale(32, 32, 0, 800, 600, 0, true)).toBeCloseTo(600 / 32);
    expect(fitScale(1, 1, 0, 8000, 8000, 0, true)).toBe(MAX_SCALE);
  });
  it('copes with empty sizes', () => {
    expect(fitScale(0, 0, 0, 800, 600)).toBe(1);
    expect(fitScale(100, 100, 0, 10, 10, 24)).toBeGreaterThan(0);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the pointer still', () => {
    const v = { scale: 1, x: 0, y: 0 };
    const z = zoomAt(v, 2, 100, 50);
    // The image point at (100, 50) was 100 px right of the image centre; at 2x it is 200 px, so the centre moves.
    expect(z).toEqual({ scale: 2, x: -100, y: -50 });
    expect(zoomAt(v, 1000, 0, 0).scale).toBe(MAX_SCALE);
  });
});

describe('clampPan', () => {
  it('centres a side smaller than the stage and limits a larger one', () => {
    expect(clampPan({ scale: 1, x: 300, y: 300 }, 400, 2000, 0, 800, 600)).toEqual({
      scale: 1,
      x: 0,
      y: 300,
    });
    expect(clampPan({ scale: 1, x: 0, y: 9000 }, 400, 2000, 0, 800, 600).y).toBe(700);
    expect(clampPan({ scale: 1, x: 0, y: 9000 }, 400, 2000, 1, 800, 600)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});

describe('steps and indexes', () => {
  it('steps through zoom levels', () => {
    expect(stepScale(1, 1)).toBe(1.5);
    expect(stepScale(1, -1)).toBe(0.75);
    expect(stepScale(0.8, 1)).toBe(1);
    expect(stepScale(32, 1)).toBe(32);
  });
  it('zooms the same amount in and out', () => {
    expect(wheelFactor(100) * wheelFactor(-100)).toBeCloseTo(1);
    expect(wheelFactor(100000)).toBe(wheelFactor(300));
  });
  it('wraps indexes', () => {
    expect(wrapIndex(0, -1, 3)).toBe(2);
    expect(wrapIndex(2, 1, 3)).toBe(0);
    expect(wrapIndex(0, 1, 0)).toBe(0);
  });
});
