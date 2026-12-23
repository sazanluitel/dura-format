import { byId, ICONS, toast } from '../ui/dom';
import { platform, type OpenedFile } from '../platform';
import { onDocumentOpened, onImageOpened, type ImageOpened } from '../events';
import { hasDocument, sourceList } from '../document/sources';
import { ui } from '../ui/toolbar';
import { closePanel, imageViewOpen, setHomeWanted } from '../ui/shell';
import { openAny, openFromHome, pickedFrom } from '../document/openFiles';
import {
  MAX_RECENT,
  byNewest,
  describeEntry,
  folderOf,
  recentId,
  upsertRecent,
  type RecentEntry,
} from './recent';
import { memoryRecentStore, openRecentStore, type RecentStore } from './recentStore';
import type { PDFPageProxy } from 'pdfjs-dist';

const THUMB_WIDTH = 176;
// Previews cost a page render each; a merge of many files only previews the first few.
const MAX_THUMBS_PER_OPEN = 3;

let store: RecentStore = memoryRecentStore();
let recent: RecentEntry[] = [];
const thumbUrls = new Map<RecentEntry, string>();

const IMAGE_ICON =
  '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 9"/></svg>';
const PDF_ICON =
  '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';

async function renderThumb(page: PDFPageProxy): Promise<Blob | undefined> {
  try {
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: THUMB_WIDTH / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    await page.render({ canvas, viewport: vp }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    canvas.width = canvas.height = 0;
    return blob ?? undefined;
  } catch (err) {
    console.warn('Could not draw a preview for the recent list', err);
    return undefined;
  }
}

async function remember(files: readonly OpenedFile[]): Promise<void> {
  const sources = sourceList();
  const now = Date.now();
  for (let i = files.length - 1; i >= 0; i--) {
    const f = files[i]!;
    const src = sources[i];
    const entry: RecentEntry = {
      id: recentId(f.name, f.bytes.length, f.origin?.path),
      name: f.name,
      size: f.bytes.length,
      // Later files of one open get slightly older times, so the first file ends up on top.
      openedAt: now - i,
      path: f.origin?.path,
      handle: f.origin?.handle,
      pages: src?.proxies.length,
      // A protected PDF's first page must not sit unencrypted in the browser's storage.
      thumb:
        src && !src.protection && !src.locked && i < MAX_THUMBS_PER_OPEN
          ? await renderThumb(src.proxies[0]!)
          : undefined,
    };
    await save(entry);
  }
  renderRecent();
}

async function rememberImage(img: ImageOpened): Promise<void> {
  const entry: RecentEntry = {
    id: recentId(img.file.name, img.file.size ?? 0, img.file.origin?.path),
    name: img.file.name,
    size: img.file.size ?? 0,
    openedAt: Date.now(),
    path: img.file.origin?.path,
    handle: img.file.origin?.handle,
    kind: 'image',
    width: img.width,
    height: img.height,
    thumb: img.thumb,
  };
  await save(entry);
  renderRecent();
}

async function save(entry: RecentEntry): Promise<void> {
  const next = upsertRecent(recent, entry);
  const kept = new Set(next.map((e) => e.id));
  try {
    await store.put(next[0]!);
    for (const gone of recent.filter((e) => !kept.has(e.id))) await store.remove(gone.id);
  } catch (err) {
    console.error('Could not update the recent list', err);
  }
  recent = next;
}

async function forget(entry: RecentEntry): Promise<void> {
  recent = recent.filter((e) => e.id !== entry.id);
  renderRecent();
  try {
    await store.remove(entry.id);
  } catch (err) {
    console.error('Could not remove a file from the recent list', err);
  }
}

async function clearRecent(): Promise<void> {
  recent = [];
  renderRecent();
  try {
    await store.clear();
  } catch (err) {
    console.error('Could not clear the recent list', err);
  }
}

async function reopen(entry: RecentEntry): Promise<void> {
  if (!entry.path && !entry.handle) {
    toast(`Choose ${entry.name} again: this browser cannot reopen files by itself`);
    await openFromHome();
    return;
  }
  let file: OpenedFile | null;
  try {
    file = await platform().reopen({ path: entry.path, handle: entry.handle });
  } catch (err) {
    console.error('Could not reopen a recent file', err);
    toast(`Could not open ${entry.name}. It may have been moved or deleted.`);
    return;
  }
  if (!file) {
    toast(`Dura Format was not allowed to read ${entry.name}`);
    return;
  }
  // openAny asks before a PDF replaces unsaved changes; an image opens over the PDF and loses nothing.
  await openAny([pickedFrom(file)]);
}

function thumbFor(entry: RecentEntry): HTMLElement {
  const box = document.createElement('span');
  box.className = 'rthumb';
  if (entry.thumb) {
    let url = thumbUrls.get(entry);
    if (!url) {
      url = URL.createObjectURL(entry.thumb);
      thumbUrls.set(entry, url);
    }
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    box.appendChild(img);
  } else box.innerHTML = entry.kind === 'image' ? IMAGE_ICON : PDF_ICON;
  return box;
}

function renderRecent(): void {
  // Free previews of entries that left the list.
  for (const [entry, url] of thumbUrls)
    if (!recent.includes(entry)) {
      URL.revokeObjectURL(url);
      thumbUrls.delete(entry);
    }
  const list = byId('recentList');
  const now = Date.now();
  list.replaceChildren(
    ...recent.map((entry) => {
      const li = document.createElement('li');
      li.className = 'ritem';
      const open = document.createElement('button');
      open.className = 'ropen';
      open.title = entry.path ? `Open ${entry.path}` : `Open ${entry.name}`;
      const text = document.createElement('span');
      text.className = 'rtext';
      const name = document.createElement('b');
      name.textContent = entry.name;
      const meta = document.createElement('small');
      meta.textContent = describeEntry(entry, now);
      text.append(name, meta);
      const folder = folderOf(entry.path);
      if (folder) {
        const where = document.createElement('small');
        where.className = 'rwhere';
        where.textContent = folder;
        text.appendChild(where);
      }
      open.append(thumbFor(entry), text);
      open.onclick = () => void reopen(entry);
      const del = document.createElement('button');
      del.className = 'ib sm rdel';
      del.title = 'Remove from the list (the file is not deleted)';
      del.setAttribute('aria-label', `Remove ${entry.name} from the list`);
      del.innerHTML = ICONS.x;
      del.onclick = () => void forget(entry);
      li.append(open, del);
      return li;
    }),
  );
  byId('recentNone').hidden = recent.length > 0;
  byId('recentClear').hidden = recent.length === 0;
}

/** Home shows the same tools as the All tools panel; the panel's buttons stay the single source of truth. */
function mirrorTools(): void {
  const home = byId('homeTools');
  const originals = [...document.querySelectorAll<HTMLButtonElement>('#pnl-tools .tgrid button')];
  const copies = originals.map((src) => {
    const b = document.createElement('button');
    b.innerHTML = src.innerHTML;
    b.dataset.for = src.id;
    b.onclick = () => {
      // With a document open the tool acts on it, so show the document.
      if (hasDocument()) {
        setHomeWanted(false);
        ui();
      }
      src.click();
    };
    return b;
  });
  home.replaceChildren(...copies);
  const sync = () =>
    copies.forEach((b, i) => {
      const src = originals[i]!;
      b.disabled = src.disabled;
      b.title = src.title;
      b.className = src.className;
    });
  sync();
  const watch = new MutationObserver(sync);
  for (const src of originals)
    watch.observe(src, { attributes: true, attributeFilter: ['disabled', 'title', 'class'] });
}

export function initHome(): void {
  mirrorTools();
  byId('recentClear').onclick = () => void clearRecent();
  byId('homeBack').onclick = () => {
    setHomeWanted(false);
    ui();
  };
  byId('bOpenEmpty').onclick = () => void openFromHome();
  // Always goes to Home and closes any open panel; the Back button on Home returns to the document.
  byId('rHome').onclick = () => {
    closePanel();
    if (hasDocument() || imageViewOpen()) setHomeWanted(true);
    ui();
  };
  onDocumentOpened((files) => {
    setHomeWanted(false);
    ui();
    void remember(files);
  });
  onImageOpened((img) => void rememberImage(img));
  renderRecent();
  void openRecentStore()
    .then(async (s) => {
      store = s;
      // Anything opened before the store was ready is merged in and saved.
      const early = recent;
      let merged = byNewest(await s.list());
      for (const e of [...early].reverse()) merged = upsertRecent(merged, e);
      for (const e of merged.filter((m) => early.some((x) => x.id === m.id))) await s.put(e);
      recent = merged.slice(0, MAX_RECENT);
      renderRecent();
    })
    .catch((err: unknown) => {
      console.warn('Recent files are not kept between visits: storage is unavailable', err);
    });
}
