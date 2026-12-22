import { S } from '../state';
import { byId, toast } from '../ui/dom';
import { hasDocument } from '../document/sources';
import { hasUnsavedChanges, markSaved } from '../document/unsaved';
import { pickedFrom } from '../document/openFiles';
import { confirmDialog } from '../ui/confirm';
import {
  closeImages,
  currentImage,
  imageList,
  onViewerChange,
  openImages,
  type CurrentImage,
} from '../imageview/viewer';
import { openDocuments } from '../viewer/viewer';
import { imagesToPdf } from '../convert/imagesToPdf';
import { pdfNameForImage } from '../convert/imageMath';
import { renderComposite } from '../render/composite';
import { platform, type PickedFile } from '../platform';
import { onDocumentOpened } from '../events';
import { cropPixels } from '../imagetools/crop';
import { closePanel, imageShown, openPanel, openPanelId, setAnnotateOpen } from '../ui/shell';
import { runSave, ui } from '../ui/toolbar';
import {
  EDIT_MIME,
  editFormat,
  editScale,
  editSize,
  editedFileName,
  isAsStored,
  redrawSize,
  type EditFormat,
} from './editMath';

/**
 * An image is marked up as a one-page PDF so every PDF tool (text, pen, highlighter, shapes, signatures)
 * works on it unchanged; Save draws that page back into an image of the picture's own size and format.
 */
interface Editing {
  source: PickedFile;
  /** The viewer's turn, flip and crop the page was made with. */
  view: string;
  name: string;
  format: EditFormat;
  /** Size in pixels of the picture on the page; the saved image gets this size. */
  pxW: number;
  pxH: number;
  back: { list: readonly PickedFile[]; index: number };
}

let editing: Editing | null = null;
let busy = false;
// Set when Mark up image was chosen with no image shown: editing starts once the picked image appears.
let pendingEdit = false;

export const editingImage = (): boolean => editing !== null && hasDocument();
export const editingName = (): string | null => (editingImage() ? editing!.name : null);

const viewOf = (c: CurrentImage): string =>
  JSON.stringify([((c.turns % 4) + 4) % 4, c.flipX, c.flipY, c.crop]);

/** Draws the picture as the viewer shows it (turned, flipped, cropped) into PNG bytes. */
async function redraw(c: CurrentImage): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const img = c.element;
  const iw = img.naturalWidth || c.width;
  const ih = img.naturalHeight || c.height;
  const turns = ((c.turns % 4) + 4) % 4;
  const fw = turns % 2 ? ih : iw;
  const fh = turns % 2 ? iw : ih;
  const part = c.crop ? cropPixels(c.crop, fw, fh) : { x: 0, y: 0, w: fw, h: fh };
  const size = redrawSize(part.w, part.h);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This computer cannot draw the picture');
    ctx.scale(size.w / part.w, size.h / part.h);
    ctx.translate(-part.x, -part.y);
    ctx.translate(fw / 2, fh / 2);
    ctx.scale(c.flipX ? -1 : 1, c.flipY ? -1 : 1);
    ctx.rotate((turns * Math.PI) / 2);
    ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The picture is too large to edit');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), w: part.w, h: part.h };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/**
 * Opens the image shown in the viewer for marking up. The same image comes back with its marks if it is
 * still open underneath; another document with unsaved changes is only replaced after asking.
 */
export async function editImage(): Promise<boolean> {
  if (busy) return false;
  const cur = currentImage();
  if (!cur) {
    toast('Wait for the image to appear, then try again');
    return false;
  }
  const view = viewOf(cur);
  const untouched = isAsStored(cur);
  if (editingImage() && editing!.source === cur.source && (editing!.view === view || untouched)) {
    editing!.back = { list: [...imageList()], index: cur.index };
    closeImages();
    return true;
  }
  if (hasDocument() && hasUnsavedChanges()) {
    const ok = await confirmDialog({
      title: `Mark up ${cur.source.name}?`,
      text: `${editingName() ?? S.name} has changes that are not saved. Marking up this image closes it and the changes are lost.`,
      ok: 'Mark up',
    });
    if (!ok) return false;
  }
  busy = true;
  const before = editing;
  try {
    toast('Preparing the image…');
    let bytes: Uint8Array;
    let pxW: number;
    let pxH: number;
    if (untouched && (cur.kind.mime === 'image/jpeg' || cur.kind.mime === 'image/png')) {
      bytes = await cur.read();
      pxW = cur.width;
      pxH = cur.height;
    } else {
      ({ bytes, w: pxW, h: pxH } = await redraw(cur));
    }
    const pdf = await imagesToPdf([{ name: cur.source.name, bytes }]);
    editing = {
      source: cur.source,
      view,
      name: cur.source.name,
      format: editFormat(cur.kind.mime),
      pxW,
      pxH,
      back: { list: [...imageList()], index: cur.index },
    };
    // A marked-up image saved from a file is a Save as; a screenshot was never saved.
    const created = cur.source.created;
    const opened = await openDocuments([{ name: pdfNameForImage(cur.source.name), bytes: pdf, created }], {
      made: true,
      message: 'Mark up the image, then Save a copy',
    });
    if (!opened) {
      editing = before;
      return false;
    }
    if (openPanelId() === 'pages') closePanel();
    closeImages();
    return true;
  } catch (err) {
    editing = before;
    console.error('Could not prepare the image for editing', err);
    toast(`Could not edit this image: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    busy = false;
    ui();
  }
}

/** Back to the photos the image came from; its marks stay open underneath until another file replaces them. */
export function backToImages(): boolean {
  if (!editingImage()) return false;
  const { list, index } = editing!.back;
  if (!list.length) return false;
  openImages([...list], index);
  return true;
}

/** Saves the marked-up image as a new file, in the original's format unless another is asked for. */
export function saveEditedImage(asked?: EditFormat): void {
  if (!editingImage()) return;
  const ed = editing!;
  if (S.editing) (document.activeElement as HTMLElement | null)?.blur();
  void runSave(async () => {
    const p = S.pord[0];
    const size = p === undefined ? undefined : S.pages[p];
    if (p === undefined || !size) throw new Error('There is no image to save');
    const want = asked ?? ed.format;
    const exact = editSize(size.w, size.h, ed.pxW, ed.pxH);
    const turned = (S.prot[p] ?? 0) % 180 !== 0;
    const job = renderComposite(p, editScale(size.w, size.h, ed.pxW), 1);
    let out = job.canvas;
    try {
      if (!(await job.promise)) throw new Error('Drawing the image was cancelled');
      out = fitTo(job.canvas, turned ? exact.h : exact.w, turned ? exact.w : exact.h);
      const blob = await new Promise<Blob | null>((resolve) =>
        out.toBlob(resolve, EDIT_MIME[want], want === 'png' ? undefined : 0.92),
      );
      if (!blob) throw new Error('The image is too large to save');
      // A browser that cannot write the format (WebP in some) gives a PNG; name the file for what it holds.
      const got = editFormat(blob.type);
      const saved = await platform().saveCopy(
        new Uint8Array(await blob.arrayBuffer()),
        editedFileName(ed.name, got),
      );
      if (!saved) return;
      markSaved();
      toast(`Saved ${saved}. Your original image is not changed.`);
    } finally {
      job.canvas.width = job.canvas.height = 0;
      out.width = out.height = 0;
    }
  });
}

/** The drawn page, stretched by at most a pixel or two to the exact size the picture had. */
function fitTo(src: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  if (src.width === w && src.height === h) return src;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

/** Mark up image: the shown image, or one picked now. */
async function markUpFromTool(): Promise<void> {
  if (imageShown(hasDocument())) {
    if (await editImage()) showAnnotate();
    return;
  }
  if (editingImage()) {
    showAnnotate();
    return;
  }
  let files;
  try {
    files = await platform().openImages();
  } catch (err) {
    console.error('The image picker failed', err);
    toast('Could not open these images');
    return;
  }
  if (!files.length) return;
  pendingEdit = true;
  openImages(files.map(pickedFrom));
}

function showAnnotate(): void {
  setAnnotateOpen(true);
  ui();
}

export function initImageEdit(): void {
  byId('tMarkup').onclick = () => void markUpFromTool();
  byId('ivMarkB').onclick = () => void editImage().then((ok) => ok && showAnnotate());
  byId('bBackImg').onclick = () => {
    backToImages();
  };
  // In the image viewer, Sign and Annotate mean "mark up this image"; capture runs before their own handlers.
  document.addEventListener(
    'click',
    (e) => {
      const b = (e.target as Element).closest<HTMLElement>('#rSign, #rAnnot');
      if (!b || !imageShown(hasDocument())) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void editImage().then((ok) => {
        if (!ok) return;
        if (b.id === 'rSign') openPanel('sign');
        else showAnnotate();
      });
    },
    true,
  );
  onViewerChange((c) => {
    if (c === 'closed') pendingEdit = false;
    if (c !== 'image' || !pendingEdit) return;
    pendingEdit = false;
    void editImage().then((ok) => ok && showAnnotate());
  });
  // Another file replaced the marked-up image.
  onDocumentOpened(() => {
    editing = null;
  });
}
