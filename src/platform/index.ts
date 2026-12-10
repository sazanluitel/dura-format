export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
}

/** The only place where the web (PWA) and desktop (Tauri) builds may differ. */
export interface Platform {
  /** Shows a file picker. Resolves null if the user cancels. */
  openPdf(): Promise<OpenedFile | null>;
  /** Shows a file picker that allows several PDFs. Resolves an empty list if the user cancels. */
  openPdfs(): Promise<OpenedFile[]>;
  /** Shows a file picker for images (any format the system can show). Resolves [] on cancel. */
  openImages(): Promise<OpenedFile[]>;
  /** PDFs opened by the operating system ("Open with", double-click); several at once open as one document. */
  onExternalOpen(cb: (files: OpenedFile[]) => void): void;
  /** Save always writes a new file; the original PDF is never overwritten. The type follows the name's extension. */
  saveCopy(bytes: Uint8Array, suggestedName: string): Promise<void>;
  saveAs?(bytes: Uint8Array, suggestedName: string): Promise<void>;
  /** Opens the system print dialog for a PDF. */
  printPdf(bytes: Uint8Array): Promise<void>;
}

let current: Platform | null = null;

export function setPlatform(p: Platform): void {
  current = p;
}

export function platform(): Platform {
  if (!current) throw new Error('Platform not initialised');
  return current;
}
