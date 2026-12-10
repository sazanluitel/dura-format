import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { opaqueBounds } from '../../src/library/process';
import {
  MIGRATED_KEY,
  dataUrlToBlob,
  migrateLegacyLibrary,
  openImageStore,
  type StoredImage,
} from '../../src/library/store';

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

const img = (id: string, pos: number): StoredImage => ({
  id,
  name: id,
  blob: new Blob(['x'], { type: 'image/png' }),
  w: 40,
  h: 20,
  pos,
});

describe('image store (IndexedDB)', () => {
  it('stores, lists in order, updates and removes images', async () => {
    const store = await openImageStore(new IDBFactory());
    await store.put(img('b', 2));
    await store.put(img('a', 1));
    expect((await store.list()).map((i) => i.id)).toEqual(['a', 'b']);
    await store.put({ ...img('a', 1), w: 55 });
    expect((await store.list())[0]!.w).toBe(55);
    await store.remove('a');
    expect((await store.list()).map((i) => i.id)).toEqual(['b']);
  });

  it('keeps data between connections', async () => {
    const factory = new IDBFactory();
    await (await openImageStore(factory)).put(img('keep', 0));
    expect((await (await openImageStore(factory)).list()).map((i) => i.id)).toEqual(['keep']);
  });
});

describe('legacy library migration', () => {
  it('copies ss-lib entries once and keeps the old key', async () => {
    const store = await openImageStore(new IDBFactory());
    const ls = new MemoryStorage();
    const lib = JSON.stringify([
      { id: 'i1', name: 'Signature', src: PNG_1PX, w: 40, h: 12.5 },
      { id: 'i2', name: 'Stamp', src: PNG_1PX, w: null, h: null },
      { id: 'bad', name: 'Broken', src: 'not a data url', w: 1, h: 1 },
    ]);
    ls.setItem('ss-lib', lib);
    expect(await migrateLegacyLibrary(store, ls)).toBe(2);
    const all = await store.list();
    expect(all.map((i) => [i.id, i.name, i.w, i.h])).toEqual([
      ['i1', 'Signature', 40, 12.5],
      ['i2', 'Stamp', null, null],
    ]);
    expect(all[0]!.blob.type).toBe('image/png');
    expect(ls.getItem('ss-lib')).toBe(lib);
    expect(ls.getItem(MIGRATED_KEY)).toBe('1');
    expect(await migrateLegacyLibrary(store, ls)).toBe(0);
  });

  it('brings over the older signature and stamp slots when there is no ss-lib', async () => {
    const store = await openImageStore(new IDBFactory());
    const ls = new MemoryStorage();
    ls.setItem('ss-sign', PNG_1PX);
    ls.setItem('ssz-sign', JSON.stringify({ w: 30, h: 10 }));
    ls.setItem('ss-stamp', PNG_1PX);
    expect(await migrateLegacyLibrary(store, ls)).toBe(2);
    expect((await store.list()).map((i) => [i.id, i.name, i.w, i.h])).toEqual([
      ['oldsign', 'Signature', 30, 10],
      ['oldstamp', 'Stamp', null, null],
    ]);
  });

  it('survives corrupt JSON in localStorage', async () => {
    const store = await openImageStore(new IDBFactory());
    const ls = new MemoryStorage();
    ls.setItem('ss-lib', '{not json');
    expect(await migrateLegacyLibrary(store, ls)).toBe(0);
    expect(ls.getItem(MIGRATED_KEY)).toBe('1');
  });

  it('decodes data URLs', async () => {
    const b = dataUrlToBlob(PNG_1PX);
    expect(b.type).toBe('image/png');
    expect(new Uint8Array(await b.arrayBuffer()).slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
    expect(() => dataUrlToBlob('hello')).toThrow();
  });
});

describe('transparent margin trimming', () => {
  const rgba = (W: number, H: number, opaque: (x: number, y: number) => boolean) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[(y * W + x) * 4 + 3] = opaque(x, y) ? 255 : 0;
    return d;
  };

  it('finds the opaque area', () => {
    const d = rgba(10, 8, (x, y) => x >= 2 && x <= 6 && y >= 1 && y <= 5);
    expect(opaqueBounds(d, 10, 8)).toEqual({ x0: 2, y0: 1, x1: 6, y1: 5 });
  });

  it('treats almost-transparent pixels as transparent', () => {
    const d = rgba(4, 4, () => false);
    d[3] = 12;
    expect(opaqueBounds(d, 4, 4)).toBeNull();
    d[3] = 13;
    expect(opaqueBounds(d, 4, 4)).toEqual({ x0: 0, y0: 0, x1: 0, y1: 0 });
  });
});
