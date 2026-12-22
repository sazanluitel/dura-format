/** Where an opened file can be read again later: a path on the desktop, a file handle in Chromium browsers. */
export interface FileOrigin {
  path?: string;
  handle?: FileSystemFileHandle;
}

export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
  /** Missing when the file cannot be found again (a plain browser file input). */
  origin?: FileOrigin;
  /** Made in the app (a screenshot, Images to PDF), not opened from a saved file: Save, not Save as. */
  created?: boolean;
}

/** A picked file that is read only when needed, so picking many photos does not load them all. */
export interface PickedFile {
  name: string;
  size?: number;
  origin?: FileOrigin;
  /** See OpenedFile.created. */
  created?: boolean;
  read(): Promise<Uint8Array>;
}

/** The images in one folder (desktop), read one at a time. */
export interface FolderImages {
  /** File names, naturally sorted ("img2" before "img10"). */
  names: string[];
  read(name: string): Promise<OpenedFile>;
}

export interface FileSink {
  /** Saves one file and resolves the name used, which differs if that name was already taken. */
  write(bytes: Uint8Array, name: string): Promise<string>;
}

/** The only place where the web (PWA) and desktop (Tauri) builds may differ. */
export interface Platform {
  /** Shows a file picker. Resolves null if the user cancels. */
  openPdf(): Promise<OpenedFile | null>;
  /** Shows a file picker that allows several PDFs. Resolves an empty list if the user cancels. */
  openPdfs(): Promise<OpenedFile[]>;
  /** Shows a file picker for images (any format the system can show). Resolves [] on cancel. */
  openImages(): Promise<OpenedFile[]>;
  /** Shows a file picker for PDFs and images together (Home's Choose file). Resolves [] on cancel. */
  openFiles(): Promise<PickedFile[]>;
  /**
   * PDFs and images opened by the operating system ("Open with", double-click); several PDFs at once open
   * as one document. The callback's promise settles once they are open. `alone` is true when the app was
   * started for these files (its window was waiting for them), so closing them may close the app.
   */
  onExternalOpen(cb: (files: OpenedFile[], alone: boolean) => void | Promise<void>): void;
  /**
   * Saves one new file; the original PDF is never overwritten. The type follows the name's extension.
   * Resolves the name it was saved under (the user may change it), or null if the user cancelled.
   */
  saveCopy(bytes: Uint8Array, suggestedName: string): Promise<string | null>;
  /**
   * Somewhere to save the several files of one action (Split parts, one image per page), chosen once.
   * Resolves null if the user cancelled.
   */
  saveMany(count: number): Promise<FileSink | null>;
  /**
   * Reads a file from the recent list again. Resolves null when that is not possible (no path or handle,
   * or the user refused access); rejects when the file is gone or unreadable.
   */
  reopen(origin: FileOrigin): Promise<OpenedFile | null>;
  /** The images in the folder of the opened image at `path`. Null where folders cannot be read (the web). */
  folderImages(path: string): Promise<FolderImages | null>;
  /** Opens a web or mail link from a PDF in the default browser or mail app. */
  openLink(url: string): Promise<void>;
  /** Opens the system print dialog for a PDF. */
  printPdf(bytes: Uint8Array): Promise<void>;
  /** Closes the app (desktop only): its window was opened just to show a file, which the user closed. */
  closeApp?: () => Promise<void>;
}

let current: Platform | null = null;

export function setPlatform(p: Platform): void {
  current = p;
}

export function platform(): Platform {
  if (!current) throw new Error('Platform not initialised');
  return current;
}

/**
 * Where the files of one action go: a single file gets the normal Save (name and place), several share
 * one chosen place. A sink's write resolves '' if the user cancelled a single save.
 */
export async function sinkFor(count: number): Promise<FileSink | null> {
  if (count === 1) return { write: async (bytes, name) => (await platform().saveCopy(bytes, name)) ?? '' };
  return platform().saveMany(count);
}
