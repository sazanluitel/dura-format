import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fixture, openApp } from './helpers';
import { SAMPLE_EXIF, buildTiff, withExif } from '../support/exif';
import { readExif } from '../../src/imageview/exif';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

type Payload = { name: string; mimeType: string; buffer: Buffer };

async function chooseFiles(page: Page, files: (string | Payload)[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  const list = files.map((f) => (typeof f === 'string' ? fixture(f) : f));
  await (await chooser).setFiles(list as string[] | Payload[]);
}

async function openCompress(page: Page, files: (string | Payload)[]): Promise<void> {
  await chooseFiles(page, files);
  await expect(page.locator('#ivImg')).toBeVisible();
  await page.locator('#ivEditB').click();
  await expect(page.locator('#ivEdit')).toBeVisible();
}

const copyLine = (page: Page) => page.locator('#ctResult div').nth(1);

async function saveCopy(page: Page, button = '#ctSave'): Promise<{ name: string; bytes: Buffer }> {
  const download = page.waitForEvent('download');
  await page.locator(button).click();
  const d = await download;
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) };
}

const ascii = (b: Buffer, at: number, len: number) => b.subarray(at, at + len).toString('latin1');

test('quality mode: live before/after, and the saved copy is a smaller JPEG', async ({ page }) => {
  await openCompress(page, ['photo.png']);
  await page.locator('#ctFormat').selectOption('jpeg');
  await page.locator('#ctModeQ').click();
  await page.locator('#ctQ').fill('60');
  await expect(copyLine(page)).toContainText('JPEG · quality 60');
  await expect(copyLine(page)).toContainText('1600 × 1000');
  await expect(page.locator('#ivSplit')).toBeVisible();
  await expect(page.locator('#ivAfter')).toHaveAttribute('src', /^blob:/);

  const { name, bytes } = await saveCopy(page);
  expect(name).toBe('photo-compressed.jpg');
  expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect(bytes.length).toBeLessThan(readFileSync(fixture('photo.png')).length);
});

test('size limit: the copy fits, made smaller in pixels when quality is not enough', async ({ page }) => {
  await openCompress(page, ['photo.png']);
  await page.locator('#ctFormat').selectOption('jpeg');
  await page.locator('#ctModeT').click();
  await page.locator('#ctChips button[data-kb="50"]').click();
  await expect(copyLine(page)).toContainText('JPEG', { timeout: 60_000 });
  const fit = await saveCopy(page);
  expect(fit.bytes.length).toBeLessThanOrEqual(50 * 1024);

  // 4 KB cannot hold a 1600 x 1000 photo at a decent quality: it gets smaller.
  await page.locator('#ctT').fill('4');
  await expect(page.locator('#ctResult')).toContainText('Made smaller in pixels', { timeout: 60_000 });
  const tiny = await saveCopy(page);
  expect(tiny.bytes.length).toBeLessThanOrEqual(4 * 1024);
});

test('converts to WebP and AVIF, resized, and turning applies to the copy', async ({ page }) => {
  await openCompress(page, ['photo.png']);
  await page.locator('#ctModeQ').click();
  await page.locator('#ctResize').selectOption('long');
  await page.locator('#ctResizeV').fill('400');
  await page.locator('#ctFormat').selectOption('webp');
  await expect(copyLine(page)).toContainText('400 × 250 · WebP');
  const webp = await saveCopy(page);
  expect(webp.name).toBe('photo-compressed.webp');
  expect(ascii(webp.bytes, 0, 4) + ascii(webp.bytes, 8, 4)).toBe('RIFFWEBP');

  await page.keyboard.press('r');
  await page.locator('#ctFormat').selectOption('avif');
  await expect(copyLine(page)).toContainText('250 × 400 · AVIF', { timeout: 60_000 });
  const avif = await saveCopy(page);
  expect(avif.name).toBe('photo-compressed.avif');
  expect(ascii(avif.bytes, 4, 8)).toBe('ftypavif');
});

test('"Remove location only" keeps the picture and drops camera details and GPS', async ({ page }) => {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    c.getContext('2d')!.fillRect(0, 0, 64, 48);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9));
    let s = '';
    for (const x of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(x);
    return btoa(s);
  });
  const jpeg = Buffer.from(withExif(Buffer.from(b64, 'base64'), buildTiff(SAMPLE_EXIF)));
  await openCompress(page, [{ name: 'durbar.jpg', mimeType: 'image/jpeg', buffer: jpeg }]);
  const { name, bytes } = await saveCopy(page, '#ctStrip');
  expect(name).toBe('durbar-clean.jpg');
  expect(readExif(new Uint8Array(bytes))).toBeNull();
  // The image data is the same bytes as before.
  expect(bytes.subarray(bytes.length - 200).equals(jpeg.subarray(jpeg.length - 200))).toBe(true);
});

test('all images of a set are saved with the same settings', async ({ page }) => {
  await openCompress(page, ['photo.png', 'red.png', 'blue-margin.png']);
  await page.locator('#ctFormat').selectOption('jpeg');
  await expect(page.locator('#ctAll')).toHaveText('Save all 3 images');
  const names: string[] = [];
  page.on('download', (d) => names.push(d.suggestedFilename()));
  await page.locator('#ctAll').click();
  await expect(page.locator('#toast')).toContainText('Saved 3 of 3 images', { timeout: 60_000 });
  expect(names.sort()).toEqual(['blue-margin-compressed.jpg', 'photo-compressed.jpg', 'red-compressed.jpg']);
});

test('the Compress images tool asks for images and opens the panel', async ({ page }) => {
  await page.locator('#rTools').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#tCompressImg').click();
  await (await chooser).setFiles([fixture('red.png')]);
  await expect(page.locator('#iv')).toBeVisible();
  await expect(page.locator('#ivEdit')).toBeVisible();
  await expect(copyLine(page)).toContainText('120 × 120');
});

/** Pixel size and the colour at (x, y) of a picture, decoded by the browser. */
async function pixelAt(page: Page, bytes: Buffer, x: number, y: number) {
  return page.evaluate(
    async ({ b64, x, y }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      return { w: bmp.width, h: bmp.height, rgb: [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)] };
    },
    { b64: bytes.toString('base64'), x, y },
  );
}

test('crop: a shape, dragging, turning with the picture, and the copy keeps only that part', async ({
  page,
}) => {
  await openCompress(page, ['photo.png']);
  const original = readFileSync(fixture('photo.png'));
  await page.keyboard.press('c');
  await expect(page.locator('#ctCropBar')).toBeVisible();
  await expect(page.locator('#ivCrop')).toHaveClass(/editing/);

  // Escape leaves crop, not the viewer.
  await page.keyboard.press('Escape');
  await expect(page.locator('#ctCropBar')).toBeHidden();
  await expect(page.locator('#iv')).toBeVisible();

  await page.locator('#ctCropB').click();
  await page.locator('#ctAspects [data-a="1:1"]').click();
  await expect(page.locator('#ivCropSize')).toHaveText('1000 × 1000');
  await page.locator('#ctCropApply').click();
  await expect(page.locator('#ctCropInfo')).toHaveText('1000 × 1000');
  await expect(copyLine(page)).toContainText('1000 × 1000', { timeout: 60_000 });

  // Same format (PNG) keeps every pixel: the copy's corner is the original's pixel (300, 0).
  const square = await saveCopy(page);
  const a = await pixelAt(page, square.bytes, 0, 0);
  const b = await pixelAt(page, original, 300, 0);
  expect([a.w, a.h]).toEqual([1000, 1000]);
  expect(a.rgb).toEqual(b.rgb);

  // Free shape: drag the right edge in by about half the box.
  await page.locator('#ctCropB').click();
  await page.locator('#ctAspects [data-a="free"]').click();
  const box = (await page.locator('#ivCropBox').boundingBox())!;
  const handle = (await page.locator('#ivCropBox i[data-h="e"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - box.width / 2, handle.y + handle.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  await page.keyboard.press('Enter');
  const kept = (await page.locator('#ctCropInfo').textContent())!;
  const [w, h] = kept.split(' × ').map(Number) as [number, number];
  expect(h).toBe(1000);
  expect(w).toBeGreaterThan(450);
  expect(w).toBeLessThan(550);

  // Turning the picture turns the crop with it.
  await page.keyboard.press('r');
  await expect(page.locator('#ctCropInfo')).toHaveText(`${h} × ${w}`);
  await expect(copyLine(page)).toContainText(`${h} × ${w}`, { timeout: 60_000 });

  await page.locator('#ctCropX').click();
  await expect(page.locator('#ctCropInfo')).toHaveText('Whole picture');
  await expect(copyLine(page)).toContainText('1000 × 1600', { timeout: 60_000 });
});
