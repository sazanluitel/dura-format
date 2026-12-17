import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fixture, openApp, openPdf } from './helpers';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

async function chooseImages(page: Page, names: string[]): Promise<void> {
  if (await page.locator('#bOpenEmpty').isHidden()) await page.locator('#rHome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  await (await chooser).setFiles(names.map(fixture));
  await expect(page.locator('#ivImg')).toBeVisible();
}

async function saveImage(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const download = page.waitForEvent('download');
  await page.locator('#bSave').click();
  const d = await download;
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) };
}

/** Size of an image, and how many of its pixels differ from another image of the same size. */
async function compare(page: Page, a: Buffer, b: Buffer) {
  return page.evaluate(
    async ({ a64, b64 }) => {
      const pixels = async (s: string) => {
        const bin = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bin]));
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(bmp, 0, 0);
        return { w: bmp.width, h: bmp.height, d: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
      };
      const [x, y] = await Promise.all([pixels(a64), pixels(b64)]);
      let diff = 0;
      if (x.w === y.w && x.h === y.h)
        for (let i = 0; i < x.d.length; i += 4)
          if (
            Math.abs(x.d[i]! - y.d[i]!) +
              Math.abs(x.d[i + 1]! - y.d[i + 1]!) +
              Math.abs(x.d[i + 2]! - y.d[i + 2]!) >
            30
          )
            diff++;
      return { w: x.w, h: x.h, diff };
    },
    { a64: a.toString('base64'), b64: b.toString('base64') },
  );
}

async function drawLine(page: Page): Promise<void> {
  await page.locator('#tools button[data-t="pen"]').click();
  const box = (await page.locator('.pg').first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5, { steps: 12 });
  await page.mouse.up();
}

test('photos show only the image tools, and Pages is hidden', async ({ page }) => {
  await chooseImages(page, ['photo.png']);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'image');
  await expect(page.locator('#rPages')).toBeHidden();
  await page.locator('#rTools').click();
  for (const id of ['#tCompressImg', '#tConvertImg', '#tMarkup', '#tImages'])
    await expect(page.locator(id)).toBeVisible();
  for (const id of ['#tSplit', '#tCompressPdf', '#tWatermark', '#tProtect', '#tMerge'])
    await expect(page.locator(id)).toBeHidden();
});

test('a PDF shows the PDF tools, not Mark up image', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'pdf');
  await expect(page.locator('#rPages')).toBeVisible();
  await page.locator('#rTools').click();
  await expect(page.locator('#tSplit')).toBeVisible();
  await expect(page.locator('#tCompressImg')).toBeVisible();
  await expect(page.locator('#tMarkup')).toBeHidden();
});

test('mark up a photo and save it as a PNG of its own size; the original is untouched', async ({ page }) => {
  const original = readFileSync(fixture('photo.png'));
  await chooseImages(page, ['photo.png']);
  await page.locator('#ivMarkB').click();
  await expect(page.locator('#iv')).toBeHidden();
  await expect(page.locator('.pg')).toHaveCount(1);
  await expect(page.locator('#docName')).toHaveText('photo.png');
  await expect(page.locator('#bBackImg')).toBeVisible();
  await expect(page.locator('#annot')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'image');
  await expect(page.locator('#rPages')).toBeHidden();

  // Unchanged, the saved image is the photo itself.
  const plain = await saveImage(page);
  expect(plain.name).toBe('photo-edited.png');
  const same = await compare(page, plain.bytes, original);
  expect([same.w, same.h]).toEqual([1600, 1000]);
  expect(same.diff).toBeLessThan(1600 * 1000 * 0.001);

  await drawLine(page);
  const marked = await saveImage(page);
  const d = await compare(page, marked.bytes, original);
  expect([d.w, d.h]).toEqual([1600, 1000]);
  expect(d.diff).toBeGreaterThan(500);

  // Back to the photos and in again: the marks are still there, with no question asked.
  await page.locator('#bBackImg').click();
  await expect(page.locator('#iv')).toBeVisible();
  await expect(page.locator('#ivName')).toHaveText('photo.png');
  await page.keyboard.press('m');
  await expect(page.locator('#iv')).toBeHidden();
  await expect(page.locator('#confirmDlg')).toBeHidden();
  await expect(page.locator('#bUndo')).toBeEnabled();
});

test('a turned photo is marked up turned; Sign in the viewer opens it with the signatures', async ({
  page,
}) => {
  await chooseImages(page, ['photo.png']);
  await page.keyboard.press('r');
  await page.locator('#rSign').click();
  await expect(page.locator('#iv')).toBeHidden();
  await expect(page.locator('#pnl-sign')).toBeVisible();
  const box = (await page.locator('.pg').first().boundingBox())!;
  expect(box.height).toBeGreaterThan(box.width);
  const saved = await saveImage(page);
  const { w, h } = await compare(page, saved.bytes, saved.bytes);
  expect([w, h]).toEqual([1000, 1600]);
});

test('marking up another photo asks before dropping unsaved marks', async ({ page }) => {
  await chooseImages(page, ['photo.png', 'red.png']);
  await page.locator('#ivMarkB').click();
  await expect(page.locator('.pg')).toHaveCount(1);
  await drawLine(page);
  await page.locator('#bBackImg').click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#ivName')).toHaveText('red.png');
  await page.locator('#ivMarkB').click();
  const dlg = page.locator('#confirmDlg');
  await expect(dlg).toContainText('Mark up red.png?');
  await page.locator('#cfCancel').click();
  await expect(page.locator('#iv')).toBeVisible();
  await page.locator('#ivMarkB').click();
  await page.locator('#cfOk').click();
  await expect(page.locator('#iv')).toBeHidden();
  await expect(page.locator('#docName')).toHaveText('red.png');
  await expect(page.locator('#bUndo')).toBeDisabled();
});
