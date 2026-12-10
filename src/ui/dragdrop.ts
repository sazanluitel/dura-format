import { byId, hasDragType, toast } from './dom';
import { addFiles } from '../library/library';
import { openDocument } from '../viewer/viewer';

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Dropping a PDF anywhere opens it; dropping images adds them to the library. */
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
    const pdf = files.find(isPdf);
    if (pdf) {
      e.preventDefault();
      pdf.arrayBuffer().then(
        (buf) => openDocument({ name: pdf.name, bytes: new Uint8Array(buf) }),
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
