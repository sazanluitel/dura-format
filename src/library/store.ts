/** A library image as kept between visits. Sizes are in millimetres. */
export interface StoredImage {
  id: string;
  name: string;
  blob: Blob;
  w: number | null;
  h: number | null;
  pos: number;
}

/** Storage for the image library. Kept behind an interface so the backend can change later. */
export interface ImageStore {
  list(): Promise<StoredImage[]>;
  put(img: StoredImage): Promise<void>;
  remove(id: string): Promise<void>;
}

const DB_NAME = 'pdf-studio';
const DB_VERSION = 1;
const STORE = 'images';

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });

export async function openImageStore(factory: IDBFactory = indexedDB): Promise<ImageStore> {
  const open = factory.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE))
      open.result.createObjectStore(STORE, { keyPath: 'id' });
  };
  const db = await req(open);
  return {
    async list() {
      const all = await req(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
      return (all as StoredImage[]).sort((a, b) => a.pos - b.pos);
    },
    async put(img) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(img);
      await done(tx);
    },
    async remove(id) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      await done(tx);
    },
  };
}

/** In-memory fallback when IndexedDB is unavailable (e.g. some private browsing modes). */
export function memoryImageStore(): ImageStore {
  const m = new Map<string, StoredImage>();
  return {
    list: async () => [...m.values()].sort((a, b) => a.pos - b.pos),
    put: async (img) => void m.set(img.id, img),
    remove: async (id) => void m.delete(id),
  };
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('Not a data URL');
  const [, mime = '', b64, payload = ''] = m;
  if (!b64) return new Blob([decodeURIComponent(payload)], { type: mime });
  const bin = atob(payload);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

type KeyValue = Pick<Storage, 'getItem' | 'setItem'>;

export const MIGRATED_KEY = 'ss-lib-idb';

interface LegacyEntry {
  id?: unknown;
  name?: unknown;
  src?: unknown;
  w?: unknown;
  h?: unknown;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

function parseJson(raw: string | null, fallback: unknown): unknown {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Copies the old localStorage library (`ss-lib`, or the older `ss-sign`/`ss-stamp` slots) into the store once.
 * The old keys are left in place so nothing is lost if the new store is cleared.
 */
export async function migrateLegacyLibrary(store: ImageStore, ls: KeyValue): Promise<number> {
  if (ls.getItem(MIGRATED_KEY)) return 0;
  const entries: LegacyEntry[] = [];
  const lib = ls.getItem('ss-lib');
  const parsed = parseJson(lib, []);
  if (Array.isArray(parsed)) entries.push(...(parsed as LegacyEntry[]));
  if (!lib) {
    for (const [slot, name] of [
      ['sign', 'Signature'],
      ['stamp', 'Stamp'],
    ] as const) {
      const src = ls.getItem(`ss-${slot}`);
      if (!src) continue;
      const z = parseJson(ls.getItem(`ssz-${slot}`), {}) as { w?: unknown; h?: unknown };
      entries.push({ id: `old${slot}`, name, src, w: z?.w, h: z?.h });
    }
  }
  const existing = new Set((await store.list()).map((i) => i.id));
  let pos = existing.size;
  let count = 0;
  for (const e of entries) {
    if (!e || typeof e.src !== 'string' || !e.src.startsWith('data:')) continue;
    const id = typeof e.id === 'string' && e.id ? e.id : `m${count}`;
    if (existing.has(id)) continue;
    let blob: Blob;
    try {
      blob = dataUrlToBlob(e.src);
    } catch (err) {
      console.warn('Skipping unreadable library image during migration', err);
      continue;
    }
    await store.put({
      id,
      name: typeof e.name === 'string' && e.name ? e.name : 'Image',
      blob,
      w: num(e.w),
      h: num(e.h),
      pos: pos++,
    });
    count++;
  }
  ls.setItem(MIGRATED_KEY, '1');
  return count;
}
