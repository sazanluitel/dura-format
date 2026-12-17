import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT,
  folderOf,
  formatSize,
  formatWhen,
  recentId,
  upsertRecent,
  type RecentEntry,
} from '../../src/home/recent';
import { openRecentStore } from '../../src/home/recentStore';

const entry = (id: string, openedAt = 0, extra: Partial<RecentEntry> = {}): RecentEntry => ({
  id,
  name: `${id}.pdf`,
  size: 100,
  openedAt,
  ...extra,
});

describe('recent file identity', () => {
  it('uses the path on the desktop, ignoring case for Windows paths only', () => {
    expect(recentId('a.pdf', 1, 'C:\\Docs\\A.pdf')).toBe(recentId('a.pdf', 2, 'c:\\docs\\a.pdf'));
    expect(recentId('a.pdf', 1, '\\\\server\\Share\\A.pdf')).toBe(
      recentId('a.pdf', 1, '\\\\SERVER\\share\\a.pdf'),
    );
    expect(recentId('a.pdf', 1, '/home/u/A.pdf')).not.toBe(recentId('a.pdf', 1, '/home/u/a.pdf'));
  });
  it('falls back to name and size without a path', () => {
    expect(recentId('a.pdf', 10)).toBe(recentId('a.pdf', 10));
    expect(recentId('a.pdf', 10)).not.toBe(recentId('a.pdf', 11));
  });
});

describe('recent list updates', () => {
  it('puts the newest first and replaces an older entry for the same file', () => {
    const list = [entry('a', 1), entry('b', 2)];
    expect(upsertRecent(list, entry('b', 3)).map((e) => e.id)).toEqual(['b', 'a']);
    expect(upsertRecent(list, entry('c', 3)).map((e) => e.id)).toEqual(['c', 'a', 'b']);
  });
  it(`keeps at most ${MAX_RECENT} entries, dropping the oldest`, () => {
    let list: RecentEntry[] = [];
    for (let i = 0; i < MAX_RECENT + 3; i++) list = upsertRecent(list, entry(`f${i}`, i));
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]!.id).toBe(`f${MAX_RECENT + 2}`);
    expect(list.some((e) => e.id === 'f0')).toBe(false);
  });
  it('keeps the stored preview, page count and handle when a reopen brings none', () => {
    const thumb = new Blob(['x']);
    const handle = {} as FileSystemFileHandle;
    const list = [entry('a', 1, { thumb, handle, pages: 4 })];
    const [a] = upsertRecent(list, entry('a', 2));
    expect(a!.thumb).toBe(thumb);
    expect(a!.handle).toBe(handle);
    expect(a!.pages).toBe(4);
    expect(a!.openedAt).toBe(2);
  });
});

describe('recent list labels', () => {
  it('formats sizes', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatSize(25 * 1024 * 1024)).toBe('25 MB');
    expect(formatSize(-1)).toBe('');
  });
  it('formats when a file was opened, in local time', () => {
    const now = new Date(2026, 11, 16, 15, 0).getTime();
    expect(formatWhen(new Date(2026, 11, 16, 9, 5).getTime(), now)).toBe('Today 09:05');
    expect(formatWhen(new Date(2026, 11, 15, 23, 59).getTime(), now)).toBe('Yesterday 23:59');
    expect(formatWhen(new Date(2026, 11, 2, 8, 0).getTime(), now)).toBe('2 Dec');
    expect(formatWhen(new Date(2025, 0, 31, 8, 0).getTime(), now)).toBe('31 Jan 2025');
  });
  it('shows the folder of a path', () => {
    expect(folderOf('C:\\Users\\me\\Docs\\a.pdf')).toBe('C:\\Users\\me\\Docs');
    expect(folderOf('/home/me/a.pdf')).toBe('/home/me');
    expect(folderOf('a.pdf')).toBe('');
    expect(folderOf(undefined)).toBe('');
  });
});

describe('recent store', () => {
  it('keeps entries between visits and removes them', async () => {
    const factory = new IDBFactory();
    const a = await openRecentStore(factory);
    await a.put(entry('a', 1, { path: 'C:\\a.pdf' }));
    await a.put(entry('b', 2));
    const b = await openRecentStore(factory);
    expect((await b.list()).map((e) => e.id).sort()).toEqual(['a', 'b']);
    await b.remove('a');
    expect((await b.list()).map((e) => e.id)).toEqual(['b']);
    await b.clear();
    expect(await b.list()).toEqual([]);
  });
  it('stores the entry without its handle when the handle cannot be stored', async () => {
    const store = await openRecentStore(new IDBFactory());
    // A function cannot be cloned into IndexedDB, like some real handles.
    const bad = { getFile: () => null } as unknown as FileSystemFileHandle;
    await store.put(entry('a', 1, { handle: bad }));
    const [saved] = await store.list();
    expect(saved!.id).toBe('a');
    expect(saved!.handle).toBeUndefined();
  });
});
