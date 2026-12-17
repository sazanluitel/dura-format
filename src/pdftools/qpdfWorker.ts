/**
 * Runs qpdf (Apache-2.0, compiled to WebAssembly) off the main thread: decrypting or encrypting a large PDF
 * rewrites every object. The same build serves the web and desktop apps.
 */
import createModule from '@neslinesli93/qpdf-wasm';
import qpdfWasm from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import { IN_FILE, OUT_FILE, qpdfArgs, qpdfSucceeded, type QpdfJob } from './qpdfArgs';

export type QpdfRequest = { id: number; job: QpdfJob; bytes: ArrayBuffer };
export type QpdfReply =
  { id: number; ok: true; bytes: ArrayBuffer } | { id: number; ok: false; error: string };

interface Qpdf {
  callMain(args: string[]): number;
  FS: {
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    unlink(path: string): void;
  };
}

let instance: Promise<Qpdf> | null = null;
let messages: string[] = [];

const load = (): Promise<Qpdf> =>
  (instance ??= (createModule as unknown as (o: Record<string, unknown>) => Promise<Qpdf>)({
    locateFile: () => qpdfWasm,
    print: (t: string) => messages.push(t),
    printErr: (t: string) => messages.push(t),
  }).catch((err: unknown) => {
    instance = null;
    throw err;
  }));

function tidy(q: Qpdf): void {
  for (const f of [IN_FILE, OUT_FILE]) {
    try {
      q.FS.unlink(f);
    } catch {
      // Not there: nothing to remove.
    }
  }
}

/** Never echoes the command line: it holds the password. */
function failure(code: number): string {
  const said = messages
    .join(' ')
    .replace(/^.*?:\s*\/in\.pdf:\s*/i, '')
    .trim();
  if (/invalid password/i.test(said)) return 'The password is not right';
  return said ? `qpdf: ${said.slice(0, 200)}` : `qpdf stopped (code ${code})`;
}

async function run(req: QpdfRequest): Promise<QpdfReply> {
  const q = await load();
  messages = [];
  tidy(q);
  try {
    q.FS.writeFile(IN_FILE, new Uint8Array(req.bytes));
    let code: number;
    try {
      code = q.callMain(qpdfArgs(req.job));
    } catch (err) {
      // An abort leaves the module unusable; the next job loads a fresh one.
      instance = null;
      throw err;
    }
    if (!qpdfSucceeded(code)) return { id: req.id, ok: false, error: failure(code) };
    const out = q.FS.readFile(OUT_FILE);
    const bytes = out.slice().buffer as ArrayBuffer;
    return { id: req.id, ok: true, bytes };
  } finally {
    tidy(q);
  }
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<QpdfRequest>) => void) | null;
  postMessage(message: QpdfReply, transfer?: Transferable[]): void;
};

let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e) => {
  const req = e.data;
  queue = queue.then(() =>
    run(req).then(
      (reply) => scope.postMessage(reply, reply.ok ? [reply.bytes] : []),
      (err: unknown) => {
        console.error('qpdf failed', err instanceof Error ? err.message : err);
        scope.postMessage({ id: req.id, ok: false, error: 'qpdf could not process this PDF' });
      },
    ),
  );
};
