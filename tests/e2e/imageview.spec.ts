import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fixture, openApp, openPdf } from './helpers';
import { SAMPLE_EXIF, buildTiff, withExif } from '../support/exif';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

type Payload = { name: string; mimeType: string; buffer: Buffer };

async function chooseFiles(page: Page, files: (string | Payload)[]): Promise<void> {
  if (await page.locator('#bOpenEmpty').isHidden()) await page.locator('#rHome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  const list = files.map((f) => (typeof f === 'string' ? fixture(f) : f));
  await (await chooser).setFiles(list as string[] | Payload[]);
}

const zoomPercent = async (page: Page): Promise<number> =>
  parseInt((await page.locator('#ivZoom').textContent()) ?? '0', 10);

/** Drops files on the window the way a file manager does. */
async function dropFiles(page: Page, files: { name: string; type: string; path: string }[]): Promise<void> {
  const payload = files.map((f) => ({ ...f, b64: readFileSync(f.path).toString('base64') }));
  await page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const f of list) {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.type }));
    }
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, payload);
}

test('an image opens from Home, fitted, and zooms, turns and closes', async ({ page }) => {
  await chooseFiles(page, ['photo.png']);
  const iv = page.locator('#iv');
  await expect(iv).toBeVisible();
  await expect(page.locator('#home')).toBeHidden();
  await expect(page.locator('#ivName')).toHaveText('photo.png');
  await expect(page.locator('#ivFacts')).toContainText('1600 × 1000');
  await expect(page).toHaveTitle('photo.png - Dura Format');

  const fitted = await zoomPercent(page);
  expect(fitted).toBeGreaterThan(5);
  expect(fitted).toBeLessThan(100);
  await page.keyboard.press('1');
  await expect(page.locator('#ivZoom')).toHaveText('100%');
  await page.keyboard.press('+');
  await expect(page.locator('#ivZoom')).toHaveText('150%');
  await page.keyboard.press('0');
  await expect(page.locator('#ivZoom')).toHaveText(`${fitted}%`);

  // The mouse wheel zooms around the pointer.
  const box = (await page.locator('#ivStage').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => zoomPercent(page)).toBeGreaterThan(fitted);
  await page.locator('#ivFit').click();

  await page.keyboard.press('r');
  await expect(page.locator('#ivImg')).toHaveAttribute('style', /rotate\(90deg\)/);
  await page.locator('#ivFlipH').click();
  await expect(page.locator('#ivImg')).toHaveAttribute('style', /scale\(-1, 1\)/);

  await page.keyboard.press('i');
  await expect(page.locator('#ivInfo')).toBeVisible();
  await expect(page.locator('#ivMeta')).toContainText('1600 × 1000 px');
  await expect(page.locator('#ivMeta')).toContainText('PNG');

  await page.keyboard.press('Escape');
  await expect(iv).toBeHidden();
  await expect(page.locator('#home')).toBeVisible();
  // It is in Recent, with a preview and its size.
  const entry = page.locator('#recentList li', { hasText: 'photo.png' });
  await expect(entry).toContainText('1600 × 1000');
  await expect(entry.locator('.rthumb img')).toHaveCount(1);
});

test('several images can be browsed with keys, buttons and the filmstrip', async ({ page }) => {
  await chooseFiles(page, ['photo.png', 'red.png', 'blue-margin.png']);
  await expect(page.locator('#ivPos')).toHaveText('1 of 3');
  // Off by default, for privacy: nothing of the other photos is drawn.
  await expect(page.locator('#ivStrip')).toBeHidden();
  await expect(page.locator('#ivStrip .ivthumb')).toHaveCount(0);
  await page.locator('#ivStripB').click();
  await expect(page.locator('#ivStripB')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#ivStrip .ivthumb')).toHaveCount(3);
  await expect(page.locator('#ivPrev')).toBeDisabled();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#ivName')).toHaveText('red.png');
  await expect(page.locator('#ivPos')).toHaveText('2 of 3');
  await page.locator('#ivStrip .ivthumb').nth(2).click();
  await expect(page.locator('#ivName')).toHaveText('blue-margin.png');
  await expect(page.locator('#ivNext')).toBeDisabled();
  await expect(page.locator('#ivStrip .ivthumb').nth(2)).toHaveAttribute('aria-selected', 'true');
  // The filmstrip draws real previews.
  await expect(page.locator('#ivStrip canvas')).toHaveCount(3);
  // T hides it again, and the choice is remembered.
  await page.keyboard.press('t');
  await expect(page.locator('#ivStrip')).toBeHidden();
  await expect(page.locator('#ivStrip .ivthumb')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('df-iv-strip'))).toBe('0');
  // Small images are not blown up to fill the window.
  await expect(page.locator('#ivZoom')).toHaveText('100%');
});

test('an SVG is shown as a picture and its script never runs', async ({ page }) => {
  await chooseFiles(page, ['script.svg']);
  await expect(page.locator('#ivFacts')).toContainText('200 × 100');
  await expect(page.locator('#ivFacts')).toContainText('SVG');
  expect(await page.evaluate(() => (window as unknown as { svgRan?: number }).svgRan)).toBeUndefined();
});

test('camera details are shown, and the location only when asked', async ({ page }) => {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#c33';
    ctx.fillRect(0, 0, 64, 48);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const x of bytes) s += String.fromCharCode(x);
    return btoa(s);
  });
  const jpeg = withExif(Buffer.from(b64, 'base64'), buildTiff(SAMPLE_EXIF));
  await chooseFiles(page, [{ name: 'durbar.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg) }]);
  await expect(page.locator('#ivFacts')).toContainText('64 × 48');
  await page.locator('#ivInfoB').click();
  const meta = page.locator('#ivMeta');
  await expect(meta).toContainText('Canon EOS R6');
  await expect(meta).toContainText('RF50mm F1.8 STM');
  await expect(meta).toContainText('1/250 s');
  await expect(meta).toContainText('f/2.8');
  await expect(meta).toContainText('400');
  await expect(meta).toContainText('50 mm');
  await expect(meta).toContainText('2026-12-17 14:05');
  await expect(page.locator('#ivGps')).toBeVisible();
  await expect(page.locator('#ivGpsVal')).toBeHidden();
  await page.locator('#ivGpsShow').click();
  await expect(page.locator('#ivGpsVal')).toHaveText('27.70567, 85.31000');
});

test('a format the browser cannot draw says so', async ({ page }) => {
  const tiff = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0]);
  await chooseFiles(page, [{ name: 'scan.tif', mimeType: 'image/tiff', buffer: tiff }]);
  await expect(page.locator('#ivMsg')).toHaveText('TIFF images cannot be shown yet.');
  await expect(page.locator('#ivImg')).toBeHidden();
});

test('images open over a PDF, which keeps its place and ignores the keys', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await chooseFiles(page, ['red.png']);
  await expect(page.locator('#iv')).toBeVisible();
  await expect(page.locator('#rPages')).toBeHidden();
  // Annotate is offered: in the viewer it marks up the image.
  await expect(page.locator('#rAnnot')).toBeEnabled();
  // T would pick the PDF's text tool; in the viewer it does nothing.
  await page.keyboard.press('t');
  await page.keyboard.press('Escape');
  await expect(page.locator('#iv')).toBeHidden();
  await expect(page.locator('.pg')).toHaveCount(3);
  await expect(page.locator('#tools button[data-t="text"]')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#rPages')).toBeVisible();
  await expect(page.locator('#rPages')).toBeEnabled();
});

test('Home leads back to the images, and opening a PDF closes them', async ({ page }) => {
  await chooseFiles(page, ['red.png']);
  await page.locator('#rHome').click();
  await expect(page.locator('#homeBack')).toContainText('red.png');
  await page.locator('#homeBack').click();
  await expect(page.locator('#iv')).toBeVisible();
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await expect(page.locator('#iv')).toBeHidden();
});

test('dropped images open in the viewer from Home, and go to Sign with a PDF shown', async ({ page }) => {
  await dropFiles(page, [{ name: 'red.png', type: 'image/png', path: fixture('red.png') }]);
  await expect(page.locator('#iv')).toBeVisible();
  await expect(page.locator('#ivName')).toHaveText('red.png');
  await page.keyboard.press('Escape');

  await openPdf(page, fixture('three-pages.pdf'), 3);
  await dropFiles(page, [{ name: 'blue-margin.png', type: 'image/png', path: fixture('blue-margin.png') }]);
  await expect(page.locator('#libN')).toHaveText('1');
  await expect(page.locator('#iv')).toBeHidden();
});

test('slideshow runs full window and Esc ends it', async ({ page }) => {
  await chooseFiles(page, ['photo.png', 'red.png']);
  await page.keyboard.press('F5');
  await expect(page.locator('#iv')).toHaveClass(/\bshow\b/);
  await expect(page.locator('.ivbar')).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#ivName')).toHaveText('red.png');
  await page.keyboard.press('Escape');
  await expect(page.locator('#iv')).not.toHaveClass(/\bshow\b/);
  await expect(page.locator('#iv')).toBeVisible();
});
