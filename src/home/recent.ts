import type { FileOrigin } from '../platform';

export interface RecentEntry extends FileOrigin {
  id: string;
  name: string;
  size: number;
  openedAt: number;
  pages?: number;
  /** Images only: the picture's size in pixels. */
  width?: number;
  height?: number;
  kind?: 'pdf' | 'image';
  /** A small JPEG of the first page, or of the image. */
  thumb?: Blob;
}

export const MAX_RECENT = 12;

/**
 * The identity of a file in the recent list. On the desktop the path decides (Windows paths ignore case);
 * otherwise name and size, the best a browser can do without a handle.
 */
export function recentId(name: string, size: number, path?: string): string {
  if (path) return `path:${/^[a-z]:[\\/]|^\\\\/i.test(path) ? path.toLowerCase() : path}`;
  return `file:${name}:${size}`;
}

/** Puts `entry` first, drops an older entry for the same file, and keeps at most `max` entries. */
export function upsertRecent(
  list: readonly RecentEntry[],
  entry: RecentEntry,
  max = MAX_RECENT,
): RecentEntry[] {
  const old = list.find((e) => e.id === entry.id);
  // Re-opening without a fresh preview or handle keeps the ones already stored.
  const merged: RecentEntry = {
    ...entry,
    thumb: entry.thumb ?? old?.thumb,
    handle: entry.handle ?? old?.handle,
    pages: entry.pages ?? old?.pages,
    width: entry.width ?? old?.width,
    height: entry.height ?? old?.height,
  };
  return [merged, ...list.filter((e) => e.id !== entry.id)].slice(0, Math.max(0, max));
}

export const byNewest = (list: readonly RecentEntry[]): RecentEntry[] =>
  [...list].sort((a, b) => b.openedAt - a.openedAt);

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "Today 14:05", "Yesterday 09:30", "12 Dec", or "12 Dec 2025" for another year; in local time. */
export function formatWhen(ts: number, now: number): string {
  const d = new Date(ts);
  const n = new Date(now);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(n) - startOfDay(d)) / 86_400_000);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  const day = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === n.getFullYear() ? day : `${day} ${d.getFullYear()}`;
}

/** The folder shown under a recent file's name on the desktop. */
/** The small grey line under a recent file's name. */
export function describeEntry(entry: RecentEntry, now: number): string {
  const extent =
    entry.kind === 'image'
      ? entry.width && entry.height
        ? `${entry.width} × ${entry.height}`
        : ''
      : entry.pages
        ? `${entry.pages} page${entry.pages === 1 ? '' : 's'}`
        : '';
  return [formatWhen(entry.openedAt, now), formatSize(entry.size), extent].filter(Boolean).join(' · ');
}

export function folderOf(path: string | undefined): string {
  if (!path) return '';
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i > 0 ? path.slice(0, i) : '';
}
