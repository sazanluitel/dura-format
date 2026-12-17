import type { FileOrigin, OpenedFile, Platform } from './index';
import { mimeFor } from '../convert/imageMath';
import { toast } from '../ui/dom';

const readFile = async (f: File, origin?: FileOrigin): Promise<OpenedFile> => ({
  name: f.name,
  bytes: new Uint8Array(await f.arrayBuffer()),
  origin,
});

// The File System Access API is only in Chromium browsers and not yet in TypeScript's DOM types.
type PermissionMode = { mode: 'read' };
interface PermissionHandle {
  queryPermission?(d: PermissionMode): Promise<PermissionState>;
  requestPermission?(d: PermissionMode): Promise<PermissionState>;
}
interface OpenPickerOptions {
  multiple?: boolean;
  types?: { description: string; accept: Record<string, string[]> }[];
}
type OpenPicker = (o: OpenPickerOptions) => Promise<FileSystemFileHandle[]>;

/**
 * The picker that returns handles, so recent files can be opened again. Automated browsers intercept it
 * and cannot answer it, so they get the plain file input (navigator.webdriver is set only there).
 */
function handlePicker(): OpenPicker | null {
  const w = window as Window & { showOpenFilePicker?: OpenPicker };
  return typeof w.showOpenFilePicker === 'function' && !navigator.webdriver
    ? w.showOpenFilePicker.bind(w)
    : null;
}

/** Reads a file through its handle, asking for permission again if the browser forgot it (needs a click). */
export async function readHandle(handle: FileSystemFileHandle): Promise<OpenedFile | null> {
  const h = handle as FileSystemFileHandle & PermissionHandle;
  const want: PermissionMode = { mode: 'read' };
  if (h.queryPermission && (await h.queryPermission(want)) !== 'granted') {
    if (!h.requestPermission || (await h.requestPermission(want)) !== 'granted') return null;
  }
  return readFile(await handle.getFile(), { handle });
}

async function pickPdfs(multiple: boolean): Promise<OpenedFile[]> {
  const picker = handlePicker();
  if (!picker) return pickFiles('application/pdf', multiple);
  let handles: FileSystemFileHandle[];
  try {
    handles = await picker({
      multiple,
      types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return [];
    throw err;
  }
  return Promise.all(handles.map(async (handle) => readFile(await handle.getFile(), { handle })));
}

/** Resolves the picked files in the order the browser lists them, or an empty list on cancel. */
function pickFiles(accept: string, multiple: boolean): Promise<OpenedFile[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.hidden = true;
    document.body.appendChild(input);
    const finish = () => input.remove();
    input.addEventListener(
      'change',
      () => {
        const files = [...(input.files ?? [])];
        finish();
        Promise.all(files.map((f) => readFile(f))).then(resolve, (err: unknown) =>
          reject(err instanceof Error ? err : new Error(String(err))),
        );
      },
      { once: true },
    );
    input.addEventListener(
      'cancel',
      () => {
        finish();
        resolve([]);
      },
      { once: true },
    );
    input.click();
  });
}

function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeFor(name) }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

let printFrame: HTMLIFrameElement | null = null;
let printUrl: string | null = null;

/**
 * Prints through the browser's own PDF viewer in an off-screen frame, so the pages print as vectors at full
 * quality. The previous frame is kept until the next print, because the print dialog may still be open.
 * If the browser will not print from a frame, the PDF opens in a new tab to print from there.
 */
export async function printPdf(bytes: Uint8Array): Promise<void> {
  printFrame?.remove();
  if (printUrl) URL.revokeObjectURL(printUrl);
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
  printUrl = url;
  const frame = document.createElement('iframe');
  frame.id = 'printFrame';
  frame.title = 'Print';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Not display:none: browsers do not load the PDF viewer in a hidden frame.
  Object.assign(frame.style, {
    position: 'fixed',
    left: '-10px',
    top: '0',
    width: '1px',
    height: '1px',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  frame.onload = () => {
    try {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
    } catch (err) {
      console.warn('Printing from a frame failed; opening the PDF instead', err);
      window.open(url, '_blank', 'noopener');
    }
  };
  frame.src = url;
  document.body.appendChild(frame);
  printFrame = frame;
}

interface LaunchParams {
  files?: readonly FileSystemHandle[];
}
interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

const isPdfName = (name: string): boolean => /\.pdf$/i.test(name);

/**
 * The installed PWA receives PDFs from "Open with" and double-clicks through the launch queue (Chrome and
 * Edge; other browsers have no file handling, and the app is opened from its own Open button there).
 */
function onExternalOpen(cb: (files: OpenedFile[]) => void): void {
  const queue = (window as Window & { launchQueue?: LaunchQueue }).launchQueue;
  if (!queue) return;
  queue.setConsumer((params) => {
    const handles = (params.files ?? []).filter(
      (h): h is FileSystemFileHandle => h.kind === 'file' && isPdfName(h.name),
    );
    if (!handles.length) return;
    Promise.all(handles.map(async (h) => readFile(await h.getFile(), { handle: h }))).then(
      cb,
      (err: unknown) => {
        console.error('Could not read the PDF the system opened', err);
        toast('Could not open this PDF');
      },
    );
  });
}

export function createWebPlatform(): Platform {
  return {
    openPdf: async () => (await pickPdfs(false))[0] ?? null,
    openPdfs: () => pickPdfs(true),
    openImages: () => pickFiles('image/*', true),
    onExternalOpen,
    saveCopy: async (bytes, name) => {
      download(bytes, name);
      return name;
    },
    // Downloads go to the browser's download folder; it may ask once to allow several.
    saveMany: async () => ({
      write: async (bytes, name) => {
        download(bytes, name);
        return name;
      },
    }),
    reopen: async (origin) => (origin.handle ? readHandle(origin.handle) : null),
    openLink: async (url) => {
      // noopener: the PDF's page gets no handle back to this app.
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    printPdf,
  };
}
