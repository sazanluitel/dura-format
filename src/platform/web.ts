import type { OpenedFile, Platform } from './index';

function pickPdf(): Promise<OpenedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf';
    input.hidden = true;
    document.body.appendChild(input);
    const finish = () => input.remove();
    input.addEventListener(
      'change',
      () => {
        const f = input.files?.[0];
        finish();
        if (!f) return resolve(null);
        f.arrayBuffer().then(
          (buf) => resolve({ name: f.name, bytes: new Uint8Array(buf) }),
          (err: unknown) => reject(err instanceof Error ? err : new Error(String(err))),
        );
      },
      { once: true },
    );
    input.addEventListener(
      'cancel',
      () => {
        finish();
        resolve(null);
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
    openPdf: pickPdf,
    // PWA "Open with" file handling is added in Phase 3.
    onExternalOpen: () => {},
    saveCopy: async (bytes, name) => download(bytes, name),
  };
}
