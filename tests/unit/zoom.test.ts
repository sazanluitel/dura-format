import { describe, expect, it } from 'vitest';
import {
  anchorScroll,
  clampScale,
  fitScale,
  formatZoom,
  parsePageInput,
  parseZoomInput,
  wheelFactor,
} from '../../src/viewer/zoomMath';

describe('typed zoom', () => {
  it('accepts numbers with or without %', () => {
    expect(parseZoomInput('85')).toBe(0.85);
    expect(parseZoomInput('85%')).toBe(0.85);
    expect(parseZoomInput(' 120 % ')).toBe(1.2);
    expect(parseZoomInput('99.5')).toBe(1);
    expect(parseZoomInput('99,5')).toBe(1);
  });
  it('clamps to 50-300%', () => {
    expect(parseZoomInput('10')).toBe(0.5);
    expect(parseZoomInput('1000')).toBe(3);
  });
  it('rejects anything else', () => {
    for (const bad of ['', 'abc', '-50', '0', '12px', '1e3', '%']) expect(parseZoomInput(bad)).toBeNull();
  });
  it('formats as a whole percentage', () => {
    expect(formatZoom(1.3)).toBe('130%');
    expect(formatZoom(0.855)).toBe('86%');
  });
  it('rounds scales to 1%', () => {
    expect(clampScale(1.2345)).toBe(1.23);
    expect(clampScale(0.1)).toBe(0.5);
  });
});

describe('Ctrl+wheel zoom', () => {
  it('zooms in when scrolling up and out when scrolling down', () => {
    expect(wheelFactor(-100, 0)).toBeGreaterThan(1);
    expect(wheelFactor(100, 0)).toBeLessThan(1);
    expect(wheelFactor(0, 0)).toBe(1);
  });
  it('gives about one button step per wheel notch', () => {
    expect(wheelFactor(-100, 0)).toBeCloseTo(1.16, 2);
  });
  it('treats line and page delta modes like pixels', () => {
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-120, 0));
    expect(wheelFactor(-0.1, 2)).toBeCloseTo(wheelFactor(-80, 0));
  });
  it('limits one event so a fast flick cannot jump the whole range', () => {
    expect(wheelFactor(-10000, 0)).toBe(wheelFactor(-300, 0));
  });
  it('is smooth for small touchpad pinch steps', () => {
    let s = 1;
    for (let i = 0; i < 50; i++) s *= wheelFactor(-2, 0);
    expect(s).toBeCloseTo(wheelFactor(-100, 0), 6);
  });
});

describe('zoom anchor', () => {
  it('keeps the point under the cursor in place', () => {
    const before = { left: 100, top: 50, width: 500, height: 700 };
    const after = { left: 50, top: 50, width: 1000, height: 1400 };
    // The cursor was 1/4 across and 1/2 down the page.
    const { dx, dy } = anchorScroll(before, after, 225, 400);
    expect(after.left + 0.25 * after.width - dx).toBe(225);
    expect(after.top + 0.5 * after.height - dy).toBe(400);
  });
  it('does not move when nothing changed', () => {
    const r = { left: 10, top: 20, width: 300, height: 400 };
    expect(anchorScroll(r, r, 50, 60)).toEqual({ dx: 0, dy: 0 });
  });
});

describe('fit to the window', () => {
  const a4 = { w: 595, h: 842 };
  it('fits the width', () => {
    expect(fitScale('width', a4, { w: 1190, h: 400 })).toBe(2);
  });
  it('fits the whole page, by whichever side is tighter', () => {
    expect(fitScale('page', a4, { w: 1190, h: 842 })).toBe(1);
    expect(fitScale('page', a4, { w: 595, h: 5000 })).toBe(1);
  });
  it('rounds down so the page never overflows', () => {
    expect(fitScale('width', a4, { w: 700, h: 0 })).toBe(1.17);
  });
  it('stays within the zoom limits', () => {
    expect(fitScale('width', a4, { w: 10000, h: 0 })).toBe(3);
    expect(fitScale('page', a4, { w: 100, h: 100 })).toBe(0.5);
  });
  it('actual size is 100%, also for a broken page size', () => {
    expect(fitScale('actual', a4, { w: 1, h: 1 })).toBe(1);
    expect(fitScale('width', { w: 0, h: 0 }, { w: 800, h: 600 })).toBe(1);
  });
});

describe('typed page number', () => {
  it('accepts whole numbers within the document', () => {
    expect(parsePageInput('1', 10)).toBe(1);
    expect(parsePageInput(' 10 ', 10)).toBe(10);
  });
  it('rejects anything else', () => {
    for (const bad of ['', '0', '11', '-1', '2.5', 'abc', '1-3']) expect(parsePageInput(bad, 10)).toBeNull();
  });
});
