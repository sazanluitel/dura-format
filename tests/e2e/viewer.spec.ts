import { expect, test } from '@playwright/test';
import { fixture, openApp, openPdf, zoomOf } from './helpers';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

const textSpan = (page: import('@playwright/test').Page, n: number, text: string) =>
  page.locator(`.pg[data-i="${n - 1}"] .textLayer span`, { hasText: text });

test('the PDF text can be selected and copied', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  const intro = textSpan(page, 1, 'Introduction alpha');
  await expect(intro).toHaveCount(1);
  await intro.dblclick({ position: { x: 10, y: 5 } });
  // Windows selects the word with its trailing space.
  expect((await page.evaluate(() => getSelection()?.toString()))?.trim()).toBe('Introduction');

  // Other tools keep using the page as before: the text layer does not take their clicks.
  await page.keyboard.press('t');
  await expect(page.locator('.pg[data-i="0"] .textLayer')).toHaveCSS('pointer-events', 'none');
});

test('a link inside the PDF goes to its page', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  await expect(page.locator('#pgInfo')).toHaveText('Page 1 of 3');
  const links = page.locator('.pg[data-i="0"] .lnk');
  await expect(links).toHaveCount(2);
  await page.locator('.pg[data-i="0"] .lnk:not([title^="http"])').click();
  await expect(page.locator('#pgInfo')).toHaveText('Page 3 of 3');
});

test('a web link asks before it opens', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  const web = page.locator('.pg[data-i="0"] .lnk[title="https://example.com/"]');
  await web.click();
  await expect(page.locator('#cfTitle')).toHaveText('Open this link?');
  await expect(page.locator('#cfText')).toContainText('https://example.com/');
  await page.locator('#cfCancel').click();

  await page.route('https://example.com/**', (r) => r.fulfill({ body: 'ok' }));
  await web.click();
  const popup = page.waitForEvent('popup');
  await page.locator('#cfOk').click();
  expect((await popup).url()).toBe('https://example.com/');
});

test('fit width, fit page and actual size', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  const main = (await page.locator('#main').boundingBox())!;
  const pageWidth = async () => (await page.locator('.pg[data-i="0"]').boundingBox())!.width;

  await page.locator('#zFit').click();
  await page.locator('#fitMenu [data-fit="width"]').click();
  expect(await pageWidth()).toBeGreaterThan(main.width - 160);
  expect(await pageWidth()).toBeLessThanOrEqual(main.width - 144);

  await page.keyboard.press('Control+0');
  const box = (await page.locator('.pg[data-i="0"]').boundingBox())!;
  expect(box.y + box.height).toBeLessThan(main.y + main.height);
  expect(box.y).toBeGreaterThan(main.y);

  await page.keyboard.press('Control+1');
  expect(await zoomOf(page)).toBe(1);
});

test('go to a page by typing its number', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('#pgInfo').click();
  await expect(page.locator('#pgGo')).toBeFocused();
  await page.locator('#pgGo').fill('7');
  await page.locator('#pgGo').press('Enter');
  await expect(page.locator('#pgInfo')).toHaveText('Page 7 of 10');

  await page.keyboard.press('Control+g');
  await page.locator('#pgGo').fill('99');
  await page.locator('#pgGo').press('Enter');
  // Out of range: the box stays open for a correction.
  await expect(page.locator('#pgGo')).toBeVisible();
  await page.locator('#pgGo').press('Escape');
  await expect(page.locator('#pgInfo')).toHaveText('Page 7 of 10');
});
