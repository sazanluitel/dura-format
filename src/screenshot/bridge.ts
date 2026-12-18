/** What the screenshot editor needs from the desktop app; tests swap in their own (window.__DURA_SHOT__). */
export interface ShotBridge {
  /** The captured screen (see parsePicture). */
  load(): Promise<ArrayBuffer>;
  /** The picture is drawn: show the window. */
  ready(): Promise<void>;
  copy(rgba: Uint8Array, width: number, height: number): Promise<void>;
  /** Resolves the saved file's path, or null if the user cancelled. */
  save(png: Uint8Array, name: string): Promise<string | null>;
  open(png: Uint8Array, name: string): Promise<void>;
  close(): Promise<void>;
}

declare global {
  interface Window {
    __DURA_SHOT__?: ShotBridge;
  }
}

async function tauriBridge(): Promise<ShotBridge> {
  const { invoke } = await import('@tauri-apps/api/core');
  return {
    load: () => invoke<ArrayBuffer>('shot_take'),
    ready: () => invoke('shot_show'),
    copy: (rgba, width, height) =>
      invoke('shot_copy', rgba, { headers: { 'x-width': String(width), 'x-height': String(height) } }),
    save: async (png, name) => {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const { writeFile } = await import('@tauri-apps/plugin-fs');
      const { join, pictureDir } = await import('@tauri-apps/api/path');
      let defaultPath = name;
      try {
        defaultPath = await join(await pictureDir(), name);
      } catch (err) {
        console.warn('Could not find the Pictures folder', err);
      }
      const path = await save({ defaultPath, filters: [{ name: 'PNG image', extensions: ['png'] }] });
      if (!path) return null;
      await writeFile(path, png);
      return path;
    },
    open: (png, name) => invoke('shot_open', png, { headers: { 'x-name': encodeURIComponent(name) } }),
    close: () => invoke('shot_close'),
  };
}

export async function bridge(): Promise<ShotBridge> {
  if (window.__DURA_SHOT__) return window.__DURA_SHOT__;
  return tauriBridge();
}
