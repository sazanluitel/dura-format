import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save, type DialogFilter } from '@tauri-apps/plugin-dialog';
import { exists, readFile, writeFile } from '@tauri-apps/plugin-fs';
import type { FileSink, FolderImages, OpenedFile, PickedFile, Platform } from './index';
import { IMAGE_EXTENSIONS } from '../imageview/format';
import { printPdf, readHandle } from './web';
import { toast } from '../ui/dom';
import { basename, dirname, freeName, join, samePath, withExtension } from './paths';
import { parseOpenedShot } from './screenshot';
import { painted } from './paint';

const PDF_FILTER: DialogFilter = { name: 'PDF', extensions: ['pdf'] };
// For the library and Images to PDF, which take the formats the canvas can re-encode.
const IMAGE_FILTER: DialogFilter = {
  name: 'Images',
  extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff'],
};
const ANY_FILTER: DialogFilter = { name: 'PDFs and images', extensions: ['pdf', ...IMAGE_EXTENSIONS] };
const SAVE_FILTERS: Record<string, DialogFilter> = {
  pdf: PDF_FILTER,
  jpg: { name: 'JPEG image', extensions: ['jpg', 'jpeg'] },
  png: { name: 'PNG image', extensions: ['png'] },
  webp: { name: 'WebP image', extensions: ['webp'] },
  avif: { name: 'AVIF image', extensions: ['avif'] },
  docx: { name: 'Word document', extensions: ['docx'] },
  xlsx: { name: 'Excel workbook', extensions: ['xlsx'] },
  txt: { name: 'Text file', extensions: ['txt'] },
};

/**
 * Files the user opened in this session. Save never writes over one of them (the original PDF is never
 * changed), and the Save dialog starts in the folder of the latest one.
 */
const originals: string[] = [];
let lastFolder = '';

function remember(path: string): void {
  if (!originals.some((o) => samePath(o, path))) originals.push(path);
  lastFolder = dirname(path) || lastFolder;
}

async function readPaths(paths: string[]): Promise<OpenedFile[]> {
  const files: OpenedFile[] = [];
  for (const path of paths) {
    files.push({ name: basename(path), bytes: await readFile(path), origin: { path } });
    remember(path);
  }
  return files;
}

const asList = (picked: string | string[] | null): string[] =>
  picked === null ? [] : Array.isArray(picked) ? picked : [picked];

async function pick(filter: DialogFilter, multiple: boolean): Promise<OpenedFile[]> {
  const picked = await open({ multiple, filters: [filter], defaultPath: lastFolder || undefined });
  return readPaths(asList(picked));
}

/** Picks PDFs and images; each is read only when it is needed. */
async function pickAny(): Promise<PickedFile[]> {
  const picked = await open({ multiple: true, filters: [ANY_FILTER], defaultPath: lastFolder || undefined });
  return asList(picked).map((path) => {
    remember(path);
    return { name: basename(path), origin: { path }, read: () => readFile(path) };
  });
}

/** Lists and reads through Rust, which only serves image files next to a file the user opened. */
async function folderImages(path: string): Promise<FolderImages | null> {
  const names = await invoke<string[]>('folder_images', { path });
  const folder = dirname(path);
  return {
    names,
    read: async (name) => {
      const data = await invoke<ArrayBuffer>('read_folder_image', { path, name });
      return { name, bytes: new Uint8Array(data), origin: { path: join(folder, name) } };
    },
  };
}

function refuseOriginal(path: string): void {
  if (originals.some((o) => samePath(o, path)))
    throw new Error('that is the original file. Choose another name: the original is never replaced');
}

async function saveCopy(bytes: Uint8Array, suggestedName: string): Promise<string | null> {
  const ext = /\.([a-z0-9]+)$/i.exec(suggestedName)?.[1]?.toLowerCase() ?? '';
  const filter = SAVE_FILTERS[ext];
  const chosen = await save({
    defaultPath: lastFolder ? join(lastFolder, suggestedName) : suggestedName,
    filters: filter ? [filter] : [],
  });
  if (!chosen) return null;
  const path = ext ? withExtension(chosen, ext) : chosen;
  refuseOriginal(path);
  await writeFile(path, bytes);
  lastFolder = dirname(path) || lastFolder;
  return basename(path);
}

/** Several files: pick a folder once; a name already taken there gets " (2)" instead of replacing it. */
async function saveMany(count: number): Promise<FileSink | null> {
  const folder = await open({
    directory: true,
    title: `Choose a folder for the ${count} files`,
    defaultPath: lastFolder || undefined,
  });
  if (typeof folder !== 'string') return null;
  lastFolder = folder;
  return {
    write: async (bytes, name) => {
      const free = await freeName(name, (n) => exists(join(folder, n)));
      const path = join(folder, free);
      refuseOriginal(path);
      await writeFile(path, bytes);
      return free;
    },
  };
}

/**
 * The app receives PDFs from the system (Open with, double-click, a second launch) through the Rust side,
 * which queues them; this takes the queue now and whenever Rust says there is more.
 */
function onExternalOpen(cb: (files: OpenedFile[], alone: boolean) => void | Promise<void>): void {
  let busy = Promise.resolve();
  const take = () => {
    busy = busy.then(async () => {
      try {
        const paths = await invoke<string[]>('take_opened_files');
        const files = paths.length ? await readPaths(paths) : [];
        // A screenshot sent here with "Open in Dura Format" comes the same way.
        const shot = parseOpenedShot(await invoke<ArrayBuffer>('take_screenshot_open'));
        if (shot) files.push({ ...shot, created: true });
        if (files.length) {
          // The window is still hidden, waiting for these files: the app was started to show them. A
          // screenshot is never saved yet, so closing it must not end the app with it.
          const alone = !shot && (await invoke<boolean>('main_waiting'));
          await cb(files, alone);
          await painted();
        }
      } catch (err) {
        console.error('Could not open the file the system handed over', err);
        toast('Could not open this file');
      }
      // A window kept hidden for this file appears only now, with the file instead of Home.
      await invoke('main_ready').catch((err: unknown) => console.error('Could not show the window', err));
    });
  };
  // Listen first, then take what is already queued, so nothing sent in between is missed.
  listen('open-files', take).then(take, (err: unknown) => {
    console.error('Could not listen for PDFs opened by the system', err);
    take();
  });
}

export function createTauriPlatform(): Platform {
  return {
    openPdf: async () => (await pick(PDF_FILTER, false))[0] ?? null,
    openPdfs: () => pick(PDF_FILTER, true),
    openImages: () => pick(IMAGE_FILTER, true),
    openFiles: pickAny,
    folderImages,
    onExternalOpen,
    saveCopy,
    saveMany,
    // Paths stay readable after a restart (persisted scope); dropped files only come with a handle.
    reopen: async (origin) =>
      origin.path
        ? ((await readPaths([origin.path]))[0] ?? null)
        : origin.handle
          ? readHandle(origin.handle)
          : null,
    // Checked again on the Rust side: only web and mail links are opened.
    openLink: (url) => invoke<void>('open_link', { url }),
    // Same as the browser: the webview's own PDF viewer prints from an off-screen frame.
    printPdf,
    closeApp: () => invoke<void>('close_main'),
  };
}
