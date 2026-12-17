import type { CompressStats } from './compressPdf';
import type { CompressReply, CompressRequest } from './protocol';

export interface CompressProgress {
  pass: number;
  passes: number;
  done: number;
  total: number;
}

export interface CompressResult {
  bytes: Uint8Array;
  level: number;
  fits: boolean;
  stats: CompressStats;
}

export class CompressCancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export type CompressJob = { mode: 'level'; level: number } | { mode: 'target'; target: number };

let worker: Worker | null = null;
let current: { id: number; reject: (e: Error) => void } | null = null;
let nextId = 1;

function stopWorker(err: Error): void {
  worker?.terminate();
  worker = null;
  current?.reject(err);
  current = null;
}

/** One compression at a time: starting another stops the one before. The bytes are copied, not taken. */
export function compressInWorker(
  bytes: Uint8Array,
  job: CompressJob,
  onProgress: (p: CompressProgress) => void,
): Promise<CompressResult> {
  stopWorker(new CompressCancelled());
  const id = nextId++;
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'compress-pdf' });
  worker = w;
  return new Promise<CompressResult>((resolve, reject) => {
    current = { id, reject };
    const finish = () => {
      if (current?.id === id) current = null;
      if (worker === w) {
        w.terminate();
        worker = null;
      }
    };
    w.onmessage = (e: MessageEvent<CompressReply>) => {
      const r = e.data;
      if (r.id !== id) return;
      if (r.type === 'progress') {
        onProgress({ pass: r.pass, passes: r.passes, done: r.done, total: r.total });
        return;
      }
      finish();
      if (r.type === 'done')
        resolve({ bytes: new Uint8Array(r.bytes), level: r.level, fits: r.fits, stats: r.stats });
      else reject(new Error(r.error));
    };
    w.onerror = (e) => {
      console.error('The Compress PDF worker stopped', e.message);
      finish();
      // Usually memory: the tab could not hold this PDF and its images at once.
      reject(new Error('Compressing stopped; this PDF may be too large for the memory available'));
    };
    const copy = bytes.slice().buffer as ArrayBuffer;
    const req: CompressRequest = { id, bytes: copy, ...job };
    try {
      w.postMessage(req, [copy]);
    } catch (err) {
      finish();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/** Stops a running compression at once and frees its memory. */
export function stopCompress(): void {
  stopWorker(new CompressCancelled());
}
