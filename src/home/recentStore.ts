import type { RecentEntry } from './recent';

export interface RecentStore {
  list(): Promise<RecentEntry[]>;
  put(entry: RecentEntry): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

// Its own database, so the image library's schema and migrations are not touched.
const DB_NAME = 'df-recent';
const DB_VERSION = 1;
const STORE = 'files';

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

export async function openRecentStore(factory: IDBFactory = indexedDB): Promise<RecentStore> {
  const open = factory.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE))
      open.result.createObjectStore(STORE, { keyPath: 'id' });
  };
  const db = await req(open);
  const write = async (fn: (s: IDBObjectStore) => void) => {
    const tx = db.transaction(STORE, 'readwrite');
    fn(tx.objectStore(STORE));
    await done(tx);
  };
  return {
    list: () => req(db.transaction(STORE).objectStore(STORE).getAll() as IDBRequest<RecentEntry[]>),
    async put(entry) {
      try {
        await write((s) => s.put(entry));
      } catch (err) {
        // Some handles cannot be stored (DataCloneError); the entry is still useful without one.
        if (!entry.handle) throw err;
        console.warn('Could not keep the file handle for the recent list', err);
        await write((s) => s.put({ ...entry, handle: undefined }));
      }
    },
    remove: (id) => write((s) => s.delete(id)),
    clear: () => write((s) => s.clear()),
  };
}

/** Used when IndexedDB is unavailable (some private windows): the list lasts until the page closes. */
export function memoryRecentStore(): RecentStore {
  const m = new Map<string, RecentEntry>();
  return {
    list: async () => [...m.values()],
    put: async (e) => void m.set(e.id, e),
    remove: async (id) => void m.delete(id),
    clear: async () => m.clear(),
  };
}
