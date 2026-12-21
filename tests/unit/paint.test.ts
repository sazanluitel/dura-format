import { describe, expect, it, vi } from 'vitest';
import { painted } from '../../src/platform/paint';

describe('waiting for the opened file to be painted', () => {
  it('waits for two frames in a visible window', async () => {
    const frames: (() => void)[] = [];
    let done = false;
    const p = painted({ visibilityState: 'visible' }, (cb) => frames.push(cb), 10_000).then(
      () => (done = true),
    );
    frames.shift()!();
    await Promise.resolve();
    expect(done).toBe(false);
    frames.shift()!();
    await p;
    expect(done).toBe(true);
  });

  it('does not wait in a hidden window, which never paints', async () => {
    const frame = vi.fn();
    await painted({ visibilityState: 'hidden' }, frame);
    expect(frame).not.toHaveBeenCalled();
  });

  it('gives up when frames stop without the page reporting hidden', async () => {
    vi.useFakeTimers();
    try {
      const p = painted({ visibilityState: 'visible' }, () => undefined, 250);
      vi.advanceTimersByTime(250);
      await expect(p).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
