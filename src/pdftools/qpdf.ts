import type { QpdfJob } from './qpdfArgs';
import type { QpdfReply, QpdfRequest } from './qpdfWorker';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./qpdfWorker.ts', import.meta.url), { type: 'module', name: 'qpdf' });
  w.onmessage = (e: MessageEvent<QpdfReply>) => {
    const r = e.data;
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if (r.ok) p.resolve(new Uint8Array(r.bytes));
    else p.reject(new Error(r.error));
  };
  w.onerror = (e) => {
    console.error('The qpdf worker stopped', e.message);
    w.terminate();
    if (worker === w) worker = null;
    for (const p of pending.values()) p.reject(new Error('qpdf stopped; this PDF may be too large'));
    pending.clear();
  };
  worker = w;
  return w;
}

/** Runs one qpdf job on a copy of the bytes; jobs run one at a time. */
export function runQpdf(bytes: Uint8Array, job: QpdfJob): Promise<Uint8Array> {
  const id = nextId++;
  const copy = bytes.slice().buffer as ArrayBuffer;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      const req: QpdfRequest = { id, job, bytes: copy };
      getWorker().postMessage(req, [copy]);
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export const decryptPdf = (bytes: Uint8Array, password: string): Promise<Uint8Array> =>
  runQpdf(bytes, { kind: 'decrypt', password });

export const encryptPdf = (bytes: Uint8Array, password: string): Promise<Uint8Array> =>
  runQpdf(bytes, { kind: 'encrypt', password });
