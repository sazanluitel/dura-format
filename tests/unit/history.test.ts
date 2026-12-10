import { describe, expect, it } from 'vitest';
import { History, type Snapshot } from '../../src/history';

const snap = (n: number): Snapshot => ({ i: [], s: [], po: [n], pr: [0] });

describe('History', () => {
  it('starts empty with nothing to undo or redo', () => {
    const h = new History();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it('undoes and redoes snapshots in order', () => {
    const h = new History();
    h.push(snap(0));
    h.push(snap(1));
    h.push(snap(2));
    expect(h.undo()?.po).toEqual([1]);
    expect(h.undo()?.po).toEqual([0]);
    expect(h.canUndo).toBe(false);
    expect(h.redo()?.po).toEqual([1]);
    expect(h.redo()?.po).toEqual([2]);
    expect(h.canRedo).toBe(false);
  });

  it('drops the redo branch when a new step is pushed', () => {
    const h = new History();
    h.push(snap(0));
    h.push(snap(1));
    h.undo();
    h.push(snap(5));
    expect(h.canRedo).toBe(false);
    expect(h.undo()?.po).toEqual([0]);
  });

  it('keeps at most 150 steps by default', () => {
    const h = new History();
    for (let i = 0; i < 200; i++) h.push(snap(i));
    expect(h.size).toBe(150);
    let last: Snapshot | null = null;
    while (h.canUndo) last = h.undo();
    expect(last?.po).toEqual([50]);
  });

  it('stores copies, so later edits do not change history', () => {
    const h = new History();
    const s = snap(0);
    h.push(s);
    h.push(snap(1));
    s.po.push(99);
    expect(h.undo()?.po).toEqual([0]);
  });

  it('rejects an invalid limit', () => {
    expect(() => new History(0)).toThrow(RangeError);
  });
});
