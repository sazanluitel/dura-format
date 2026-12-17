import type { EncodeRequest, WorkerReply } from './protocol';

export interface EncodeResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  size: number;
}

export class EncodeCancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

type Pending = { resolve: (r: EncodeResult) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
// The worker keeps the last picture it decoded; the same picture is not sent again.
let lastKey = '';

function rejectAll(err: Error): void {
  lastKey = '';
  for (const p of pending.values()) p.reject(err);
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'image-tools' });
  w.onmessage = (e: MessageEvent<WorkerReply>) => {
    const r = e.data;
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if (r.ok)
      p.resolve({
        bytes: new Uint8Array(r.bytes),
        width: r.width,
        height: r.height,
        size: r.bytes.byteLength,
      });
    else {
      // The worker may not have kept the picture; send it again next time.
      lastKey = '';
      p.reject(new Error(r.error));
    }
  };
  w.onerror = (e) => {
    console.error('The image worker stopped', e.message);
    worker = null;
    w.terminate();
    rejectAll(new Error('The image tools stopped working. Try again.'));
  };
  worker = w;
  return w;
}

export type EncodeJob = Omit<EncodeRequest, 'id' | 'bytes'> & { bytes?: Uint8Array };

/** Jobs run one at a time, in order. The file bytes are copied, so the caller keeps its own. */
export function encodeImage(req: EncodeJob): Promise<EncodeResult> {
  const id = nextId++;
  // Same picture, same turn: the worker's decoded copy still matches.
  const key = `${req.sourceKey}|${req.turns}|${req.flipX}|${req.flipY}`;
  const send = key !== lastKey;
  const bytes = send && req.bytes ? (req.bytes.slice().buffer as ArrayBuffer) : undefined;
  const full: EncodeRequest = { ...req, id, bytes, pixels: send ? req.pixels : undefined };
  lastKey = key;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      getWorker().postMessage(full, full.bytes ? [full.bytes] : []);
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/** Stops whatever is running (a slow AVIF encode cannot be interrupted otherwise) and frees its memory. */
export function stopEncoding(): void {
  worker?.terminate();
  worker = null;
  rejectAll(new EncodeCancelled());
}

/** Frees the decoded picture the worker keeps between jobs. */
export function forgetDecoded(): void {
  lastKey = '';
  worker?.postMessage({ type: 'forget' });
}
