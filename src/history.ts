import type { Item, Stroke } from './state';

export interface Snapshot {
  i: Item[];
  s: Stroke[];
  po: number[];
  pr: number[];
}

/** Undo/redo stack of serialized snapshots, so later edits to live objects cannot change history. */
export class History {
  private stack: string[] = [];
  private index = -1;

  constructor(private readonly limit = 150) {
    if (!Number.isInteger(limit) || limit < 1)
      throw new RangeError('History limit must be a positive integer');
  }

  reset(): void {
    this.stack = [];
    this.index = -1;
  }

  push(snap: Snapshot): void {
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(JSON.stringify(snap));
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
  }

  get canUndo(): boolean {
    return this.index > 0;
  }

  get canRedo(): boolean {
    return this.index < this.stack.length - 1;
  }

  get size(): number {
    return this.stack.length;
  }

  undo(): Snapshot | null {
    if (!this.canUndo) return null;
    this.index--;
    return this.current();
  }

  redo(): Snapshot | null {
    if (!this.canRedo) return null;
    this.index++;
    return this.current();
  }

  private current(): Snapshot {
    const raw = this.stack[this.index];
    if (raw === undefined) throw new Error('History index out of range');
    return JSON.parse(raw) as Snapshot;
  }
}
