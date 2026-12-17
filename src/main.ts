// Styles and fonts are linked from index.html so they load before the first paint.
import { S } from './state';
import { setPlatform } from './platform';
import { createWebPlatform } from './platform/web';
import { isTauri } from '@tauri-apps/api/core';
import { initToolbar, loadUnit, ui } from './ui/toolbar';
import { initKeyboard } from './items/keyboard';
import { initDragDrop } from './ui/dragdrop';
import { initLibrary, initLibraryUi, renderLib } from './library/library';
import { drawItems } from './items/items';
import { fitPageTools, initViewer, openDocuments } from './viewer/viewer';
import { initUnsavedTracking } from './document/unsaved';
import { confirmReplace } from './document/replace';
import { initHome } from './home/home';
import { initNavigation } from './viewer/navigation';
import { initFind } from './viewer/find';
import { initSidePanel } from './viewer/sidePanel';
import { initPresent } from './viewer/present';
import { registerServiceWorker } from './pwa/register';
import { initStatusBar, updatePageInfo } from './ui/statusbar';
import { initViews } from './organize/view';
import { initTools } from './organize/tools';
import { initSaveSelected } from './organize/saveSelected';
import { initTheme } from './ui/theme';
import { initShell } from './ui/shell';

// The desktop app runs the same page inside Tauri; only the platform layer differs.
const platform = isTauri() ? (await import('./platform/tauri')).createTauriPlatform() : createWebPlatform();
setPlatform(platform);

initTheme();
initShell(() => {
  fitPageTools();
  updatePageInfo();
});
loadUnit();
initToolbar();
initKeyboard();
initDragDrop();
initLibraryUi();
initViewer();
initStatusBar();
initViews();
initTools();
initSaveSelected();
initHome();
initNavigation();
initFind();
initSidePanel();
initPresent();
renderLib();
void initLibrary();
// Text boxes are measured on screen, so measure again once web fonts have loaded.
void document.fonts.ready.then(() => {
  if (S.items.some((i) => i.kind === 'text')) drawItems();
});
ui();
initUnsavedTracking();

/** A PDF opened from outside replaces the open one, so ask first if that would lose changes. */
async function openFromSystem(files: Parameters<typeof openDocuments>[0]): Promise<void> {
  const name = files.length === 1 ? files[0]!.name : `${files.length} PDFs`;
  if (await confirmReplace(name)) await openDocuments(files);
}
// Registered last, so a PDF handed over at launch opens into a fully set-up app.
platform.onExternalOpen((files) => void openFromSystem(files));
registerServiceWorker();
if (isTauri()) void import('./platform/defaultApp').then((m) => m.offerDefaultPdfApp());
