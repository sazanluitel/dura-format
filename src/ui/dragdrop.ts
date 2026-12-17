import { byId, hasDragType } from './dom';
import { addFiles } from '../library/library';
import { openAny } from '../document/openFiles';
import { isImageName, isPdfName } from '../imageview/format';
import { hasDocument } from '../document/sources';
import { homeShown, imageShown } from './shell';
import type { PickedFile } from '../platform';

const isPdf = (f: File) => f.type === 'application/pdf' || isPdfName(f.name);
const isImage = (f: File) => /^image\//.test(f.type) || isImageName(f.name);

type HandleItem = DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> };

interface Dropped {
  file: File;
  handle: Promise<FileSystemFileHandle | null>;
}

/**
 * Dropped files with their file handles where the browser gives them (Chromium), so they can be reopened
 * from the recent list. Handles must be asked for during the drop event itself, before any await.
 */
function droppedFiles(e: DragEvent): Dropped[] {
  const out: Dropped[] = [];
  for (const item of [...(e.dataTransfer?.items ?? [])] as HandleItem[]) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) continue;
    const handle = (item.getAsFileSystemHandle?.() ?? Promise.resolve(null)).then(
      (h) => (h?.kind === 'file' ? (h as FileSystemFileHandle) : null),
      (err: unknown) => {
        console.warn('No file handle for a dropped file', err);
        return null;
      },
    );
    out.push({ file, handle });
  }
  return out;
}

async function picked(list: Dropped[]): Promise<PickedFile[]> {
  return Promise.all(
    list.map(async ({ file, handle }) => {
      const h = await handle;
      return {
        name: file.name,
        size: file.size,
        origin: h ? { handle: h } : undefined,
        read: async () => new Uint8Array(await file.arrayBuffer()),
      };
    }),
  );
}

/** With a PDF on screen, dropped images are signatures and stamps for it; elsewhere they are to be viewed. */
const imagesOpen = (): boolean => homeShown(hasDocument()) || imageShown(hasDocument());

/**
 * Dropping PDFs anywhere opens them (several open as one document). Images open in the image viewer from
 * Home or the viewer, and go to the Sign library while a PDF is shown.
 */
export function initDragDrop(): void {
  const overlay = byId('drop');
  let depth = 0;
  const hide = () => {
    depth = 0;
    overlay.style.display = 'none';
  };

  addEventListener('dragenter', (e) => {
    if (hasDragType(e, 'Files')) {
      depth++;
      overlay.textContent = imagesOpen()
        ? 'Drop PDFs or images to open'
        : 'Drop a PDF to open, or images to add to Sign';
      overlay.style.display = 'flex';
    }
  });
  addEventListener('dragleave', () => {
    if (--depth <= 0) hide();
  });
  addEventListener('dragover', (e) => {
    if (hasDragType(e, 'Files')) e.preventDefault();
  });
  addEventListener('drop', (e) => {
    hide();
    const all = droppedFiles(e);
    const pdfs = all.filter((d) => isPdf(d.file));
    const images = all.filter((d) => !isPdf(d.file) && isImage(d.file));
    if (pdfs.length) {
      e.preventDefault();
      void picked(pdfs).then(openAny);
    } else if (images.length && imagesOpen()) {
      e.preventDefault();
      void picked(images).then(openAny);
    } else if (images.length) {
      e.preventDefault();
      addFiles(images.map((d) => d.file));
    }
  });

  const zone = byId('upZone');
  zone.ondragover = (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.add('over');
  };
  zone.ondragleave = () => zone.classList.remove('over');
  zone.ondrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('over');
    hide();
    if (e.dataTransfer?.files) addFiles(e.dataTransfer.files);
  };
}
