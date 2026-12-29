import { describe, expect, it } from 'vitest';
import {
  clampBar,
  clampRect,
  distToSegment,
  handleAt,
  parsePicture,
  placeBar,
  placeOptions,
  resizeRect,
  shotName,
  windowAt,
} from '../../src/screenshot/geometry';
import {
  TEXT_MAX,
  TEXT_MIN,
  hitMark,
  markBox,
  markHandleAt,
  mosaicBlock,
  moveMark,
  pickMark,
  resizeMark,
  type Mark,
} from '../../src/screenshot/marks';
import { comboFromKey, describeShot, parseOpenedShot } from '../../src/platform/screenshot';

describe('screenshot selection', () => {
  const sel = { x: 100, y: 100, w: 200, h: 100 };
  it('finds corners, edges and the inside', () => {
    expect(handleAt(sel, 100, 100, 6)).toBe('nw');
    expect(handleAt(sel, 303, 198, 6)).toBe('se');
    expect(handleAt(sel, 200, 97, 6)).toBe('n');
    expect(handleAt(sel, 297, 150, 6)).toBe('e');
    expect(handleAt(sel, 200, 150, 6)).toBe('move');
    expect(handleAt(sel, 50, 50, 6)).toBeNull();
  });
  it('resizes, flips past the opposite edge, and moves within the screen', () => {
    expect(resizeRect(sel, 'se', 50, 20, 1000, 800)).toEqual({ x: 100, y: 100, w: 250, h: 120 });
    expect(resizeRect(sel, 'w', 250, 0, 1000, 800)).toEqual({ x: 300, y: 100, w: 50, h: 100 });
    expect(resizeRect(sel, 'move', 900, -500, 1000, 800)).toEqual({ x: 800, y: 0, w: 200, h: 100 });
    expect(resizeRect(sel, 'nw', -500, -500, 1000, 800)).toEqual({ x: 0, y: 0, w: 300, h: 200 });
  });
  it('keeps a selection on whole pixels inside the screen', () => {
    expect(clampRect({ x: -5.4, y: 10.6, w: 2000, h: 0 }, 1920, 1080)).toEqual({
      x: 0,
      y: 11,
      w: 1920,
      h: 1,
    });
  });
  it('picks the front-most window under the pointer', () => {
    const front = { x: 50, y: 50, w: 100, h: 100 };
    const back = { x: 0, y: 0, w: 400, h: 400 };
    expect(windowAt([front, back], 60, 60)).toBe(front);
    expect(windowAt([front, back], 300, 300)).toBe(back);
    expect(windowAt([front, back], 500, 500)).toBeNull();
  });
  it('puts the toolbar under the selection, else above, always on screen', () => {
    expect(placeBar({ x: 100, y: 100, w: 400, h: 100 }, 300, 40, 1280, 800)).toEqual({ x: 200, y: 208 });
    expect(placeBar({ x: 100, y: 700, w: 400, h: 90 }, 300, 40, 1280, 800)).toEqual({ x: 200, y: 652 });
    const full = placeBar({ x: 0, y: 0, w: 1280, h: 800 }, 300, 40, 1280, 800);
    expect(full.y).toBe(800 - 40 - 8);
    expect(placeBar({ x: 0, y: 100, w: 50, h: 50 }, 300, 40, 1280, 800).x).toBe(8);
  });
  it('keeps a dragged toolbar on the screen', () => {
    expect(clampBar({ x: 50, y: 60 }, 300, 40, 1280, 800)).toEqual({ x: 50, y: 60 });
    expect(clampBar({ x: -20, y: -5 }, 300, 40, 1280, 800)).toEqual({ x: 0, y: 0 });
    expect(clampBar({ x: 5000, y: 5000 }, 300, 40, 1280, 800)).toEqual({ x: 980, y: 760 });
  });
  it('puts the options on the preferred side of the toolbar, or the other when they do not fit', () => {
    expect(placeOptions(300, 40, 40, 800, true)).toBe(346);
    expect(placeOptions(300, 40, 40, 800, false)).toBe(254);
    expect(placeOptions(750, 40, 40, 800, true)).toBe(704);
    expect(placeOptions(10, 40, 40, 800, false)).toBe(56);
  });
});

describe('screenshot picture and names', () => {
  it('reads the picture the app sends and refuses a damaged one', () => {
    const buf = new ArrayBuffer(16 + 16 + 2 * 1 * 4);
    const v = new DataView(buf);
    [2, 1, 144, 1].forEach((n, i) => v.setUint32(i * 4, n, true));
    [-5, 6, 70, 80].forEach((n, i) => v.setInt32(16 + i * 4, n, true));
    new Uint8Array(buf, 32).set([1, 2, 3, 255, 4, 5, 6, 255]);
    const p = parsePicture(buf);
    expect([p.width, p.height, p.dpi]).toEqual([2, 1, 144]);
    expect(p.windows).toEqual([{ x: -5, y: 6, w: 70, h: 80 }]);
    expect([...p.rgba]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
    expect(() => parsePicture(buf.slice(0, buf.byteLength - 1))).toThrow();
    expect(() => parsePicture(new ArrayBuffer(4))).toThrow();
  });
  it('names files by time, without characters Windows refuses', () => {
    expect(shotName(new Date(2026, 11, 18, 9, 5, 7))).toBe('Screenshot 2026-12-18 090507.png');
  });
  it('reads a screenshot handed to the main window', () => {
    const name = new TextEncoder().encode('Screenshot a.png');
    const buf = new Uint8Array(2 + name.length + 3);
    new DataView(buf.buffer).setUint16(0, name.length, true);
    buf.set(name, 2);
    buf.set([137, 80, 78], 2 + name.length);
    const got = parseOpenedShot(buf.buffer)!;
    expect(got.name).toBe('Screenshot a.png');
    expect([...got.bytes]).toEqual([137, 80, 78]);
    expect(parseOpenedShot(new ArrayBuffer(0))).toBeNull();
  });
});

describe('screenshot marks', () => {
  const mark = (m: Partial<Mark>): Mark => ({
    kind: 'rect',
    color: '#f00',
    size: 4,
    pts: [0, 0, 100, 50],
    ...m,
  });
  it('the eraser finds a rectangle by its border, not its empty inside', () => {
    expect(hitMark(mark({}), 100, 25, 3)).toBe(true);
    expect(hitMark(mark({}), 50, 25, 3)).toBe(false);
  });
  it('finds arrows and pen lines near the line', () => {
    expect(hitMark(mark({ kind: 'arrow' }), 50, 26, 3)).toBe(true);
    expect(hitMark(mark({ kind: 'arrow' }), 50, 0, 3)).toBe(false);
    expect(hitMark(mark({ kind: 'pen', pts: [0, 0, 10, 0, 10, 10] }), 11, 5, 2)).toBe(true);
    expect(hitMark(mark({ kind: 'mosaic' }), 50, 25, 0)).toBe(true);
  });
  it('mosaic blocks are large enough to hide text at any scaling', () => {
    expect(mosaicBlock(1)).toBe(14);
    expect(mosaicBlock(1.5)).toBe(21);
    expect(mosaicBlock(0.25)).toBe(8);
  });
  it('measures distance to a segment, ends included', () => {
    expect(distToSegment(5, 5, 0, 0, 10, 0)).toBe(5);
    expect(distToSegment(-3, 4, 0, 0, 10, 0)).toBe(5);
  });
});

describe('adjusting a drawn mark', () => {
  const mark = (m: Partial<Mark>): Mark => ({
    kind: 'rect',
    color: '#f00',
    size: 4,
    pts: [0, 0, 100, 50],
    ...m,
  });
  it('moves every point', () => {
    expect(moveMark(mark({ kind: 'pen', pts: [0, 0, 10, 5] }), 3, -2).pts).toEqual([3, -2, 13, 3]);
  });
  it('resizes a box by one handle, flipping past the opposite edge', () => {
    expect(resizeMark(mark({}), 'se', 20, 10).pts).toEqual([0, 0, 120, 60]);
    expect(resizeMark(mark({}), 'w', 150, 0).pts).toEqual([100, 0, 150, 50]);
    expect(resizeMark(mark({ kind: 'ellipse' }), 'n', 0, 10).pts).toEqual([0, 10, 100, 50]);
  });
  it('moves one end of an arrow only', () => {
    const a = mark({ kind: 'arrow' });
    expect(resizeMark(a, 'b', 10, 10).pts).toEqual([0, 0, 110, 60]);
    expect(resizeMark(a, 'a', -5, 0).pts).toEqual([-5, 0, 100, 50]);
  });
  it('scales text with its corner, within limits', () => {
    const t = mark({ kind: 'text', size: 20, pts: [10, 10], text: 'Hi' });
    const h = markBox(t).h;
    expect(resizeMark(t, 'se', 0, h).size).toBeCloseTo(40);
    expect(resizeMark(t, 'se', -1000, -1000).size).toBe(TEXT_MIN);
    expect(resizeMark(t, 'se', 0, 100000).size).toBe(TEXT_MAX);
  });
  it('pen and highlighter only move', () => {
    const p = mark({ kind: 'pen', pts: [0, 0, 10, 10] });
    expect(resizeMark(p, 'se', 5, 5)).toBe(p);
  });
  it('finds the grip under the pointer for each kind', () => {
    expect(markHandleAt(mark({}), 100, 50, 4)).toBe('se');
    expect(markHandleAt(mark({}), 50, 0, 4)).toBe('n');
    expect(markHandleAt(mark({}), 30, 0, 4)).toBe('move');
    expect(markHandleAt(mark({}), 50, 25, 4)).toBeNull();
    expect(markHandleAt(mark({ kind: 'arrow' }), 99, 49, 4)).toBe('b');
    expect(markHandleAt(mark({ kind: 'arrow' }), 1, 1, 4)).toBe('a');
    expect(markHandleAt(mark({ kind: 'arrow' }), 50, 25, 4)).toBe('move');
    expect(markHandleAt(mark({ kind: 'mosaic' }), 50, 25, 4)).toBe('move');
    expect(markHandleAt(mark({ kind: 'pen', pts: [0, 0, 10, 0] }), 5, 1, 3)).toBe('move');
  });
  it('picks the front-most mark, and boxes only by their outline', () => {
    const marks = [mark({}), mark({ pts: [50, 0, 150, 50] })];
    expect(pickMark(marks, 100, 25, 3)).toBe(0);
    expect(pickMark(marks, 50, 25, 3)).toBe(1);
    expect(pickMark(marks, 75, 25, 3)).toBeNull();
    expect(pickMark([...marks, mark({ kind: 'mosaic', pts: [60, 10, 90, 40] })], 75, 25, 3)).toBe(2);
  });
});

describe('screenshot shortcut setting', () => {
  const key = (
    code: string,
    mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {},
  ) => ({
    key: '',
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...mods,
  });
  it('turns key presses into shortcuts', () => {
    expect(comboFromKey(key('KeyA', { altKey: true }))).toBe('Alt+A');
    expect(comboFromKey(key('Digit3', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+3');
    expect(comboFromKey(key('F9', { ctrlKey: true, altKey: true }))).toBe('Ctrl+Alt+F9');
    expect(comboFromKey(key('PrintScreen'))).toBe('PrintScreen');
    expect(comboFromKey(key('AltLeft', { altKey: true }))).toBeNull();
    expect(comboFromKey(key('KeyA', { metaKey: true }))).toBeNull();
  });
  it('explains the state, including a shortcut taken by another app', () => {
    const base = {
      supported: true,
      platform: 'windows' as const,
      enabled: true,
      running: true,
      shortcut: 'Alt+A',
      registered: true,
      manual: null,
    };
    expect(describeShot(base).warn).toBe(false);
    expect(describeShot({ ...base, registered: false })).toMatchObject({ warn: true });
    expect(describeShot({ ...base, registered: false }).text).toContain('WeChat');
    expect(describeShot({ ...base, enabled: false }).text).toMatch(/^Off/);
    expect(describeShot({ ...base, running: false }).warn).toBe(true);
    expect(describeShot(base).text).toContain('starts with Windows');
    const linux = describeShot({ ...base, platform: 'linux', shortcut: 'Ctrl+Alt+A' });
    expect(linux.text).toContain('Ctrl+Alt+A');
    expect(linux.text).toContain('keyboard settings');
    const manual = describeShot({
      ...base,
      platform: 'linux',
      manual: '/usr/bin/dura-format --screenshot-now',
    });
    expect(manual.text).toContain('runs this command');
    expect(manual.warn).toBe(false);
    expect(linux.text).not.toContain('Windows');
  });
});
