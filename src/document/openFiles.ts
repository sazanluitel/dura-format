import { platform, type OpenedFile, type PickedFile } from '../platform';
import { classify, isImageName, isPdfName, type FileKind } from '../imageview/format';
import { openImages } from '../imageview/viewer';
import { basename, dirname, join } from '../platform/paths';
import { openDocuments } from '../viewer/viewer';
import { confirmReplace } from './replace';
import { toast } from '../ui/dom';

export const pickedFrom = (f: OpenedFile): PickedFile => ({
  name: f.name,
  size: f.bytes.length,
  origin: f.origin,
  created: f.created,
  read: async () => f.bytes,
});

/** By name when it says, so picking many photos reads none of them here; by content otherwise. */
async function kindOf(f: PickedFile): Promise<FileKind | null> {
  if (isPdfName(f.name)) return 'pdf';
  if (isImageName(f.name)) return 'image';
  return classify(f.name, await f.read());
}

/**
 * On the desktop, one image opens with the other images of its folder, like a photo viewer. Rust lists
 * and reads them, and only image files next to a file the user opened.
 */
async function withFolder(only: PickedFile): Promise<{ sources: PickedFile[]; start: number } | null> {
  const path = only.origin?.path;
  if (!path) return null;
  const folder = await platform().folderImages(path);
  if (!folder || folder.names.length < 2) return null;
  const me = basename(path);
  let start = folder.names.indexOf(me);
  if (start < 0) start = folder.names.findIndex((n) => n.toLowerCase() === me.toLowerCase());
  if (start < 0) return null;
  const dir = dirname(path);
  const sources = folder.names.map((name, i): PickedFile =>
    i === start
      ? only
      : { name, origin: { path: join(dir, name) }, read: async () => (await folder.read(name)).bytes },
  );
  return { sources, start };
}

async function openImageFiles(images: PickedFile[]): Promise<void> {
  if (images.length === 1) {
    try {
      const folder = await withFolder(images[0]!);
      if (folder) return openImages(folder.sources, folder.start);
    } catch (err) {
      console.warn('Could not list the other images in the folder', err);
    }
  }
  openImages(images, 0);
}

/**
 * Opens what the user picked, dropped or the system handed over: PDFs as one document (asking first if
 * that loses changes), images in the image viewer over it.
 */
export async function openAny(files: PickedFile[]): Promise<void> {
  if (!files.length) return;
  try {
    const kinds = await Promise.all(files.map(kindOf));
    const pdfs = files.filter((_, i) => kinds[i] === 'pdf');
    const images = files.filter((_, i) => kinds[i] === 'image');
    if (pdfs.length) {
      const name = pdfs.length === 1 ? pdfs[0]!.name : `${pdfs.length} PDFs`;
      if (!(await confirmReplace(name))) return;
      const opened = await Promise.all(
        pdfs.map(async (f): Promise<OpenedFile> => ({
          name: f.name,
          bytes: await f.read(),
          origin: f.origin,
          created: f.created,
        })),
      );
      await openDocuments(opened);
      if (images.length) toast('Images and PDFs open separately: open the images on their own to view them');
      return;
    }
    if (images.length) return await openImageFiles(images);
    toast('Dura Format opens PDFs and images');
  } catch (err) {
    console.error('Could not open the chosen files', err);
    toast('Could not open this file');
  }
}

/** Home's Choose file: PDFs and images in one picker. */
export async function openFromHome(): Promise<void> {
  let picked: PickedFile[];
  try {
    picked = await platform().openFiles();
  } catch (err) {
    console.error('The file picker failed', err);
    toast('Could not open this file');
    return;
  }
  await openAny(picked);
}
