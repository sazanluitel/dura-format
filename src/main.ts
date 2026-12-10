// Styles and fonts are linked from index.html so they load before the first paint.
import { S } from './state';
import { setPlatform } from './platform';
import { createWebPlatform } from './platform/web';
import { initToolbar, loadUnit, ui } from './ui/toolbar';
import { initKeyboard } from './items/keyboard';
import { initDragDrop } from './ui/dragdrop';
import { initLibrary, initLibraryUi, renderLib } from './library/library';
import { drawItems } from './items/items';
import { initViewer, openDocument } from './viewer/viewer';
import { initStatusBar } from './ui/statusbar';
import { initViews } from './organize/view';
import { initTools } from './organize/tools';
import { initSaveSelected } from './organize/saveSelected';

const platform = createWebPlatform();
setPlatform(platform);
platform.onExternalOpen((f) => void openDocument(f));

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
renderLib();
void initLibrary();
// Text boxes are measured on screen, so measure again once web fonts have loaded.
void document.fonts.ready.then(() => {
  if (S.items.some((i) => i.kind === 'text')) drawItems();
});
ui();
