import { byId, hasDragType, toast } from './dom';
import { addFiles } from '../library/library';
import { openDocuments } from '../viewer/viewer';

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

type HandleItem = DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> };

/**
 * Dropped PDFs with their file handles where the browser gives them (Chromium), so they can be reopened
 * from the recent list. Handles must be asked for during the drop event itself, before any await.
 */
function droppedPdfs(e: DragEvent): { file: File; handle: Promise<FileSystemFileHandle | null> }[] {
  const out: { file: File; handle: Promise<FileSystemFileHandle | null> }[] = [];
  for (const item of [...(e.dataTransfer?.items ?? [])] as HandleItem[]) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file || !isPdf(file)) continue;
    const handle = (item.getAsFileSystemHandle?.() ?? Promise.resolve(null)).then(
      (h) => (h?.kind === 'file' ? (h as FileSystemFileHandle) : null),
      (err: unknown) => {
        console.warn('No file handle for a dropped PDF', err);
        return null;
      },
    );
    out.push({ file, handle });
  }
  return out;
}

/** Dropping PDFs anywhere opens them (several open as one document); dropping images adds them to the library. */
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
    const files = [...(e.dataTransfer?.files ?? [])];
    const pdfs = droppedPdfs(e);
    if (pdfs.length) {
      e.preventDefault();
      Promise.all(
        pdfs.map(async ({ file, handle }) => {
          const h = await handle;
          return {
            name: file.name,
            bytes: new Uint8Array(await file.arrayBuffer()),
            origin: h ? { handle: h } : undefined,
          };
        }),
      ).then(
        (opened) => openDocuments(opened),
        (err: unknown) => {
          console.error(err);
          toast('Could not open this PDF');
        },
      );
    } else if (files.some((f) => /^image\//.test(f.type))) {
      e.preventDefault();
      addFiles(files);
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
