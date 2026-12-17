import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { clickTool, fixture, openApp, openPdf } from './helpers';
import { jpegComponents } from '../../src/pdftools/compressMath';

// Each test builds a 4 MB PDF and runs real codecs; size-limit runs several passes.
test.describe.configure({ timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

/** A detailed photo-like JPEG, made by the browser so it is a real one. */
async function photoJpeg(page: Page, w: number, h: number): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ w, h }) => {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1d4ed8');
      g.addColorStop(1, '#f59e0b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      let x = 1;
      for (let i = 0; i < img.data.length; i += 4) {
        x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
        const n = ((x >> 16) & 63) - 32;
        const d = img.data;
        for (let k = i; k < i + 3; k++) d[k] = d[k]! + n;
      }
      ctx.putImageData(img, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
      return [...new Uint8Array(await blob.arrayBuffer())];
    },
    { w, h },
  );
  return Buffer.from(bytes);
}

/** Two pages: a large colour photo (JPEG) and the PNG fixture; then a gray scan stored as Flate. */
async function photoPdf(page: Page, path: string): Promise<number> {
  const doc = await PDFDocument.create();
  const jpg = await doc.embedJpg(await photoJpeg(page, 2400, 1800));
  const p1 = doc.addPage([842, 595]);
  p1.drawImage(jpg, { x: 0, y: 0, width: 842, height: 595 });
  const png = await doc.embedPng(readFileSync(fixture('photo.png')));
  const p2 = doc.addPage([595, 842]);
  p2.drawImage(png, { x: 40, y: 400, width: 515, height: 322 });
  const w = 1200;
  const h = 1600;
  const gray = new Uint8Array(w * h);
  let x = 5;
  for (let i = 0; i < gray.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    gray[i] = 200 + ((x >> 16) & 31);
  }
  const ctx = doc.context;
  const scan = ctx.register(
    ctx.flateStream(gray, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: w,
      Height: h,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
    }),
  );
  p2.node.setXObject(PDFName.of('Scan'), scan);
  const bytes = await doc.save();
  writeFileSync(path, bytes);
  return bytes.length;
}

async function saveCopy(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const download = page.waitForEvent('download');
  await page.locator('#cpSave').click();
  const d = await download;
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) };
}

function images(doc: PDFDocument): PDFRawStream[] {
  return doc.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter(
      (o): o is PDFRawStream =>
        o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
    );
}

const num = (s: PDFRawStream, k: string) => (s.dict.get(PDFName.of(k)) as PDFNumber).asNumber();

test('strength: photos and scans are made smaller and the copy is a valid PDF', async ({ page }, info) => {
  const path = info.outputPath('photos.pdf');
  const before = await photoPdf(page, path);
  await openPdf(page, path, 2);
  await clickTool(page, '#tCompressPdf');
  await expect(page.locator('#cpDlg')).toBeVisible();
  await expect(page.locator('#cpResult')).toContainText('This PDF:');
  await page.locator('#cpModeL').click();
  await page.locator('#cpL').fill('50');
  await expect(page.locator('#cpLV')).toHaveText('Medium');
  await expect(page.locator('#cpLHint')).toContainText('dpi');
  await page.locator('#cpGo').click();
  await expect(page.locator('#cpResult .down')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('#cpResult')).toContainText('of 3 images made smaller');

  const { name, bytes } = await saveCopy(page);
  expect(name).toBe('photos-compressed.pdf');
  expect(bytes.length).toBeLessThan(before / 2);
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(2);
  const imgs = images(doc);
  const photo = imgs.find((s) => num(s, 'Width') > 1000 && jpegComponents(s.contents) === 3);
  // Landscape A4 at about 147 dpi: the 2400 px photo comes back near 1720 px.
  expect(photo && num(photo, 'Width')).toBeLessThan(1800);
  const scan = imgs.find((s) => s.dict.get(PDFName.of('ColorSpace')) === PDFName.of('DeviceGray'));
  expect(scan?.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
  expect(jpegComponents(scan!.contents)).toBe(1);

  // Changing the strength asks for a new run before saving.
  await page.locator('#cpL').fill('90');
  await expect(page.locator('#cpSave')).toBeHidden();
  await expect(page.locator('#cpGo')).toBeVisible();

  // The copy opens and shows its pages.
  await page.locator('#cpClose').click();
  const out = info.outputPath('photos-compressed.pdf');
  writeFileSync(out, bytes);
  await openPdf(page, out, 2);
});

test('size limit: the copy fits under the size typed', async ({ page }, info) => {
  const path = info.outputPath('photos.pdf');
  await photoPdf(page, path);
  await openPdf(page, path, 2);
  await clickTool(page, '#tCompressPdf');
  await page.locator('#cpModeT').click();
  await page.locator('#cpTU').selectOption('KB');
  await page.locator('#cpT').fill('400');
  await page.locator('#cpGo').click();
  await expect(page.locator('#cpResult')).toContainText('Fits under 400 KB', { timeout: 120_000 });
  const { bytes } = await saveCopy(page);
  expect(bytes.length).toBeLessThanOrEqual(400 * 1024);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
});

test('Stop ends the work and nothing is offered to save', async ({ page }, info) => {
  const path = info.outputPath('photos.pdf');
  await photoPdf(page, path);
  await openPdf(page, path, 2);
  await clickTool(page, '#tCompressPdf');
  await page.locator('#cpModeT').click();
  await page.locator('#cpChips button[data-kb="500"]').click();
  await page.locator('#cpGo').click();
  await expect(page.locator('#cpProg')).toBeVisible();
  await page.locator('#cpStop').click();
  await expect(page.locator('#cpResult')).toContainText('Stopped');
  await expect(page.locator('#cpSave')).toBeHidden();
  await expect(page.locator('#cpGo')).toBeEnabled();
});

test('a text-only PDF says honestly why it barely shrinks', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await clickTool(page, '#tCompressPdf');
  await page.locator('#cpModeL').click();
  await page.locator('#cpGo').click();
  await expect(page.locator('#cpResult')).toContainText('already compact', { timeout: 30_000 });
});
