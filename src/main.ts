import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/caveat/500.css';
import '@fontsource/caveat/700.css';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/700.css';
import './ui/styles.css';

import { S } from './state';
import { setPlatform } from './platform';
import { createWebPlatform } from './platform/web';
import { initToolbar, loadUnit, ui } from './ui/toolbar';
import { initKeyboard } from './items/keyboard';
import { initDragDrop } from './ui/dragdrop';
import { initLibrary, initLibraryUi, renderLib } from './library/library';
import { drawItems } from './items/items';
import { fitPageTools, openDocument } from './viewer/viewer';

const platform = createWebPlatform();
setPlatform(platform);
platform.onExternalOpen((f) => void openDocument(f));

loadUnit();
initToolbar();
initKeyboard();
initDragDrop();
initLibraryUi();
addEventListener('resize', fitPageTools);
renderLib();
void initLibrary();
// Text boxes are measured on screen, so measure again once web fonts have loaded.
void document.fonts.ready.then(() => {
  if (S.items.some((i) => i.kind === 'text')) drawItems();
});
ui();
