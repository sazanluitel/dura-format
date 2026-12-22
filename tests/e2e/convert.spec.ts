import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  clickPagePoint,
  fixture,
  inspect,
  isRed,
  openApp,
  openPdf,
  save,
  uploadImages,
  clickTool,
} from './helpers';

const sizes = (pages: { w: number; h: number }[]) => pages.map((p) => [Math.round(p.w), Math.round(p.h)]);

/** A 300 x 200 green JPEG made by the browser (no EXIF, so it is embedded as it is). */
async function greenJpeg(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 300;
    c.height = 200;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(0, 0, 300, 200);
    return c.toDataURL('image/jpeg', 0.95).split(',')[1]!;
  });
  return Buffer.from(b64, 'base64');
}

async function pickImages(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await clickTool(page, '#tImages');
  await (await chooser).setFiles(files);
}

const png = (name: string) => ({ name, mimeType: 'image/png', buffer: readFileSync(fixture(name)) });

/** Size of a saved image and the colour at (x, y) in its pixels. */
async function readImage(page: Page, d: Download, x: number, y: number) {
  const b64 = readFileSync(await d.path()).toString('base64');
  return page.evaluate(
    async ([data, px, py]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes]));
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
      return { w: bmp.width, h: bmp.height, rgb: [r!, g!, b!] as [number, number, number] };
    },
    [b64, x, y] as const,
  );
}

async function saveAs(page: Page, format: 'JPG' | 'PNG', count: number): Promise<Download[]> {
  const got: Download[] = [];
  const done = new Promise<void>((resolve) =>
    page.on('download', (d) => {
      got.push(d);
      if (got.length === count) resolve();
    }),
  );
  await page.locator('#bSaveMore').click();
  await expect(page.locator('#saveMenu')).toBeVisible();
  await page.getByRole('menuitem', { name: `Save as ${format}` }).click();
  await expect(page.locator('#saveMenu')).toBeHidden();
  await done;
  return got.sort((a, b) => a.suggestedFilename().localeCompare(b.suggestedFilename()));
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('Images to PDF makes one page per image, in order, and opens it', async ({ page }) => {
  const jpg = { name: 'green photo.jpg', mimeType: 'image/jpeg', buffer: await greenJpeg(page) };
  await pickImages(page, [png('red.png'), jpg, png('blue-margin.png')]);
  await expect(page.locator('#toast')).toContainText('Opened 3 pages');
  await expect(page.locator('#grid .gtile')).toHaveCount(3);
  // A PDF made in the app has never been saved: Save, not Save as.
  await page.locator('#vSingle').click();
  await expect(page.locator('#bSaveLbl')).toHaveText('Save');

  const res = await inspect(page, await save(page), { scale: 1, samples: [{ page: 1, x: 100, y: 75 }] });
  // 96 dpi: 120 px -> 90 pt, 300 x 200 px -> 225 x 150 pt, 200 x 100 px -> 150 x 75 pt.
  expect(sizes(res.pages)).toEqual([
    [90, 90],
    [225, 150],
    [150, 75],
  ]);
  const [r, g, b] = res.samples[0]!.mean;
  expect(g).toBeGreaterThan(120);
  expect(r).toBeLessThan(80);
  expect(b).toBeLessThan(110);
});

test('Images to PDF with a document open adds the pages at the end', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await pickImages(page, [png('red.png')]);
  await expect(page.locator('#toast')).toContainText('Added 1 page');
  await expect(page.locator('#pgInfo')).toHaveText('4 pages · 1 selected');
});

test('Save as JPG saves every page with what was placed on it', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^="red"]').click();
  await clickPagePoint(page, 1, 200, 300);
  await page.keyboard.press('Escape');

  const files = await saveAs(page, 'JPG', 3);
  expect(files.map((d) => d.suggestedFilename())).toEqual([
    'three-pages-page-1.jpg',
    'three-pages-page-2.jpg',
    'three-pages-page-3.jpg',
  ]);
  const k = 200 / 72;
  const img = await readImage(page, files[1]!, Math.round(200 * k), Math.round(300 * k));
  expect(img.w).toBe(Math.floor(520 * k));
  expect(isRed(img.rgb)).toBe(true);
  const blank = await readImage(page, files[0]!, Math.round(200 * k), Math.round(300 * k));
  expect(blank.rgb.every((c) => c > 240)).toBe(true);
});

test('Save as PNG in Multi page view saves only the selected pages', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.locator('#vGrid').click();
  await page.locator('#grid .gtile[data-i="2"]').click();
  const files = await saveAs(page, 'PNG', 1);
  expect(files[0]!.suggestedFilename()).toBe('three-pages-page-3.png');
  expect((await readImage(page, files[0]!, 0, 0)).w).toBe(Math.floor((540 * 200) / 72));
});

test('the Save as menu closes with Esc and its PDF option is the normal Save', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.locator('#bSaveMore').click();
  await expect(page.getByRole('menuitem', { name: 'Save as PDF' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#saveMenu')).toBeHidden();
  await expect(page.locator('#bSaveMore')).toBeFocused();

  await page.locator('#bSaveMore').click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Save as PDF' }).click();
  expect((await download).suggestedFilename()).toBe('three-pages-signed.pdf');
});

test('Images to PDF also takes other formats, such as WEBP', async ({ page }) => {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 80;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, 160, 80);
    return c.toDataURL('image/webp').split(',')[1]!;
  });
  await pickImages(page, [{ name: 'red.webp', mimeType: 'image/webp', buffer: Buffer.from(b64, 'base64') }]);
  await expect(page.locator('#toast')).toContainText('Opened 1 page');
  const res = await inspect(page, await save(page), { scale: 1, samples: [{ page: 0, x: 60, y: 30 }] });
  expect(sizes(res.pages)).toEqual([[120, 60]]);
  expect(isRed(res.samples[0]!.mean)).toBe(true);
});
