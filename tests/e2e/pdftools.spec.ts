import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import { clickTool, fixture, openApp, openPdf, save } from './helpers';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

async function download(page: Page, action: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const d = page.waitForEvent('download');
  await action();
  const got = await d;
  return { name: got.suggestedFilename(), bytes: readFileSync((await got.path())!) };
}

const hasEncrypt = (b: Buffer) => /\/Encrypt\b(?!Metadata)/.test(b.toString('latin1'));

async function openWithPassword(page: Page, path: string, password: string, pages: number): Promise<void> {
  if (await page.locator('#bOpenEmpty').isHidden()) await page.locator('#rHome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  await (await chooser).setFiles(path);
  await expect(page.locator('#pwDlg')).toBeVisible();
  await page.locator('#pwInput').fill(password);
  await page.keyboard.press('Enter');
  await expect(page.locator('.pg')).toHaveCount(pages);
}

/** Image XObjects drawn on each page, as a count per page. */
async function imagesPerPage(bytes: Buffer): Promise<number[]> {
  const doc = await PDFDocument.load(bytes);
  return doc
    .getPages()
    .map((p) => p.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0);
}

test('Protect PDF saves an AES-256 copy that asks for its password', async ({ page }, info) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await clickTool(page, '#tProtect');
  await page.locator('#prPw').fill('पासवर्ड-42');
  await page.locator('#prPw2').fill('पासवर्ड-4');
  await page.locator('#prGo').click();
  await expect(page.locator('#prInfo')).toHaveText('The two passwords are not the same');
  await page.locator('#prPw2').fill('पासवर्ड-42');
  const { name, bytes } = await download(page, () => page.locator('#prGo').click());
  expect(name).toBe('three-pages-protected.pdf');
  expect(hasEncrypt(bytes)).toBe(true);
  expect(bytes.toString('latin1')).toContain('/V 5');
  await expect(page.locator('#prDlg')).toBeHidden();

  const path = info.outputPath(name);
  writeFileSync(path, bytes);
  await openWithPassword(page, path, 'पासवर्ड-42', 3);
});

test('a password PDF can now be saved, and Unlock saves it without the password', async ({ page }) => {
  await openWithPassword(page, fixture('password.pdf'), 'secret', 1);
  const signed = await save(page);
  expect(hasEncrypt(signed)).toBe(false);
  expect((await PDFDocument.load(signed)).getPageCount()).toBe(1);
  await expect(page.locator('#toast')).toContainText('without the password');

  const { name, bytes } = await download(page, () => clickTool(page, '#tUnlock'));
  expect(name).toBe('password-unlocked.pdf');
  expect(hasEncrypt(bytes)).toBe(false);
});

test('Unlock on a PDF without a password says so', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await clickTool(page, '#tUnlock');
  await expect(page.locator('#toast')).toContainText('no password');
});

test('Page numbers and Watermark are drawn on every page and shown', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  const before = await imagesPerPage(readFileSync(fixture('three-pages.pdf')));

  await clickTool(page, '#tNumbers');
  await page.locator('#numSkip').check();
  await expect(page.locator('#numInfo')).toHaveText('Page 2 shows "Page 1 of 2".');
  await page.locator('#numGo').click();
  await expect(page.locator('#toast')).toContainText('Page numbers added');
  await expect(page.locator('.pg')).toHaveCount(3);

  await clickTool(page, '#tWatermark');
  await page.locator('#wmText').fill('मस्यौदा DRAFT');
  await page.locator('#wmDlg [data-c="red"]').click();
  await page.locator('#wmGo').click();
  await expect(page.locator('#toast')).toContainText('Watermark added');

  const bytes = await save(page);
  // Cover: watermark only; the others: a number and the watermark.
  expect(await imagesPerPage(bytes)).toEqual([before[0]! + 1, before[1]! + 2, before[2]! + 2]);
});

test('Multi page view: duplicate and insert a blank page, each one undo step', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('#vGrid').click();
  await expect(page.locator('#grid')).toBeVisible();
  await page.locator('#pgSel').fill('2');
  await page.locator('#pgSel').press('Enter');
  await page.locator('#gDup').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(11);
  await page.locator('#pgSel').fill('11');
  await page.locator('#pgSel').press('Enter');
  await page.locator('#gBlank').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(12);
  // With pages selected, Save would save only those.
  await page.locator('#pgSel').fill('');
  await page.locator('#pgSel').press('Enter');

  const widths = async () =>
    (await PDFDocument.load(await save(page))).getPages().map((p) => Math.round(p.getWidth()));
  // ten-pages.pdf: page n is 400 + 10n points wide; the blank copies the size of the page before it.
  expect(await widths()).toEqual([410, 420, 420, 430, 440, 450, 460, 470, 480, 490, 500, 500]);

  await page.locator('#bUndo').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(11);
  await page.locator('#bUndo').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(10);
});

test('PDF to text and PDF to JPG or PNG', async ({ page }) => {
  await openPdf(page, fixture('text-table.pdf'), 2);
  const txt = await download(page, () => clickTool(page, '#tText'));
  expect(txt.name).toBe('text-table.txt');
  const text = txt.bytes.toString('utf8');
  expect(text).toMatch(/^Page 1\r\n/);
  expect(text).toContain('Second page in landscape');

  await clickTool(page, '#tToImages');
  await expect(page.locator('#toImgInfo')).toContainText('2 pages');
  await page.locator('input[name="toImgF"][value="png"]').check();
  const png = await download(page, () => page.locator('#toImgGo').click());
  expect(png.name).toMatch(/\.png$/);
  expect([...png.bytes.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
});
