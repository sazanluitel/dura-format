import type { OpenedFile, Platform } from './index';

const readFile = async (f: File): Promise<OpenedFile> => ({
  name: f.name,
  bytes: new Uint8Array(await f.arrayBuffer()),
});

/** Resolves the picked files in the order the browser lists them, or an empty list on cancel. */
function pickPdfs(multiple: boolean): Promise<OpenedFile[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf';
    input.multiple = multiple;
    input.hidden = true;
    document.body.appendChild(input);
    const finish = () => input.remove();
    input.addEventListener(
      'change',
      () => {
        const files = [...(input.files ?? [])];
        finish();
        Promise.all(files.map(readFile)).then(resolve, (err: unknown) =>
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
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function createWebPlatform(): Platform {
  return {
    openPdf: async () => (await pickPdfs(false))[0] ?? null,
    openPdfs: () => pickPdfs(true),
    // PWA "Open with" file handling is added in Phase 3.
    onExternalOpen: () => {},
    saveCopy: async (bytes, name) => download(bytes, name),
  };
}
