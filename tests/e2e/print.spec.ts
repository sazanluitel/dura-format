import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickPagePoint, fixture, inspect, isRed, openApp, openPdf, uploadImages } from './helpers';

const sizes = (pages: { w: number; h: number }[]) => pages.map((p) => [Math.round(p.w), Math.round(p.h)]);

/** The PDF handed to the browser's print dialog (headless browsers cannot show the dialog itself). */
async function printedPdf(page: Page, previous: string | null = null): Promise<Buffer> {
  const frame = page.locator('#printFrame');
  await expect(frame).toHaveAttribute('src', /^blob:/);
  if (previous) await expect(frame).not.toHaveAttribute('src', previous);
  const b64 = await page.evaluate(async () => {
    const src = (document.getElementById('printFrame') as HTMLIFrameElement).src;
    const bytes = new Uint8Array(await (await fetch(src)).arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

const frameSrc = (page: Page) => page.locator('#printFrame').getAttribute('src');

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, fixture('three-pages.pdf'), 3);
});

test('Print prints every page with what was placed on it', async ({ page }) => {
  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^=\"red\"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await clickPagePoint(page, 1, 200, 300);
  await page.keyboard.press('Escape');

  await page.locator('#bPrint').click();
  const res = await inspect(page, await printedPdf(page), {
    scale: 1,
    samples: [{ page: 1, x: 200, y: 300 }],
  });
  expect(sizes(res.pages)).toEqual([
    [500, 700],
    [520, 720],
    [540, 740],
  ]);
  expect(isRed(res.samples[0]!.mean)).toBe(true);
});

test('the page tools print or save just that page', async ({ page }) => {
  await page.locator('.pg[data-i="1"] [data-a="print"]').click();
  const printed = await inspect(page, await printedPdf(page), {});
  expect(sizes(printed.pages)).toEqual([[520, 720]]);

  // Printing again replaces the previous print.
  const first = await frameSrc(page);
  await page.locator('.pg[data-i="2"] [data-a="print"]').click();
  expect(sizes((await inspect(page, await printedPdf(page, first), {})).pages)).toEqual([[540, 740]]);
  await expect(page.locator('#printFrame')).toHaveCount(1);

  await page.locator('.pg[data-i="1"] [data-a="save"]').click();
  await expect(page.locator('#ssTitle')).toHaveText('Save page as new file');
  await expect(page.locator('#ssName')).toHaveValue('three-pages-page-2');
  const download = page.waitForEvent('download');
  await page.locator('#ssName').press('Enter');
  const d = await download;
  expect(d.suggestedFilename()).toBe('three-pages-page-2.pdf');
  const saved = await inspect(page, readFileSync(await d.path()), {});
  expect(sizes(saved.pages)).toEqual([[520, 720]]);
});

test('in Multi page view, Print prints the selected pages', async ({ page }) => {
  await page.locator('#vGrid').click();
  await page.locator('#grid .gtile[data-i="2"]').click();
  await expect(page.locator('#bPrint')).toHaveAttribute('title', 'Print the selected page');
  await page.locator('#bPrint').click();
  expect(sizes((await inspect(page, await printedPdf(page), {})).pages)).toEqual([[540, 740]]);
});
