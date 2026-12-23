import { expect, test } from '@playwright/test';
import { fixture, openApp, openPdf } from './helpers';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  // openApp clears localStorage and the library; the recent list has its own database.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const r = indexedDB.deleteDatabase('df-recent');
        r.onsuccess = r.onerror = r.onblocked = () => resolve();
      }),
  );
  await page.reload();
});

test('Home is shown when nothing is open, with the tools and an empty recent list', async ({ page }) => {
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('.bar')).toBeHidden();
  await expect(page.locator('#main .sbar')).toBeHidden();
  await expect(page.locator('#rHome')).toHaveClass(/on/);
  await expect(page.locator('#recentNone')).toBeVisible();
  await expect(page.locator('#recentClear')).toBeHidden();
  await expect(page.locator('#homeTools button')).toHaveText([
    'Merge PDFs',
    'Images to PDF',
    'Split PDF',
    'Compress PDF',
    'Rearrange',
    'PDF to Word',
    'PDF to Excel',
    'PDF to text',
    'PDF to JPG or PNG',
    'Page numbers',
    'Watermark',
    'Protect PDF',
    'Unlock PDF',
    'Compress images',
    'Resize or convert images',
    'Mark up image',
  ]);
});

test('an opened PDF goes to the recent list; Home and Back switch between Home and the document', async ({
  page,
}) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await expect(page.locator('#home')).toBeHidden();
  await expect(page.locator('.bar')).toBeVisible();

  await page.locator('#rHome').click();
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#homeBack')).toContainText('three-pages.pdf');
  const item = page.locator('#recentList .ritem');
  await expect(item).toHaveCount(1);
  await expect(item.locator('b')).toHaveText('three-pages.pdf');
  await expect(item.locator('small').first()).toContainText(/Today \d\d:\d\d · .+ · 3 pages/);
  await expect(item.locator('.rthumb img')).toHaveCount(1);
  // Annotation tools make no sense over Home.
  await expect(page.locator('#rAnnot')).toBeDisabled();

  await page.locator('#homeBack').click();
  await expect(page.locator('#home')).toBeHidden();
  await expect(page.locator('#pgInfo')).toHaveText('Page 1 of 3');
});

test('the recent list is kept between visits; without a handle the file is chosen again', async ({
  page,
}) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await expect
    .poll(() => page.evaluate(() => document.querySelectorAll('#recentList .ritem').length))
    .toBe(1);
  await page.reload();
  await expect(page.locator('#recentList .ritem')).toHaveCount(1);

  const chooser = page.waitForEvent('filechooser');
  await page.locator('#recentList .ropen').click();
  await expect(page.locator('#toast')).toContainText('Choose three-pages.pdf again');
  await (await chooser).setFiles(fixture('three-pages.pdf'));
  await expect(page.locator('.pg')).toHaveCount(3);
  await expect(page.locator('#home')).toBeHidden();
});

test('entries can be removed one by one or all at once', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await openPdf(page, fixture('two-landscape.pdf'), 2);
  await page.locator('#rHome').click();
  const items = page.locator('#recentList .ritem');
  await expect(items.locator('b')).toHaveText(['two-landscape.pdf', 'three-pages.pdf']);

  await items.first().hover();
  await items.first().locator('.rdel').click();
  await expect(items.locator('b')).toHaveText(['three-pages.pdf']);

  await page.locator('#recentClear').click();
  await expect(items).toHaveCount(0);
  await expect(page.locator('#recentNone')).toBeVisible();
  await page.reload();
  await expect(page.locator('#recentNone')).toBeVisible();
});

test('a tool started from Home acts on the open document and shows it', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('#rHome').click();
  await page.locator('#homeTools button[data-for="tArrange"]').click();
  await expect(page.locator('#home')).toBeHidden();
  await expect(page.locator('#grid')).toBeVisible();
});

test('Home tool buttons follow the state of the panel tools', async ({ page }) => {
  await page.locator('#rTools').click();
  await openPdf(page, fixture('two-landscape.pdf'), 2);
  await page.locator('#rHome').click();
  await expect(page.locator('#homeTools button[data-for="tSplit"]')).toBeEnabled();
  await page.locator('#homeBack').click();
  // Deleting a page leaves one: Split is turned off in the panel, and on Home with it.
  await page.locator('.pg').first().locator('[data-a="del"]').click();
  await page.locator('#rHome').click();
  await expect(page.locator('#homeTools button[data-for="tSplit"]')).toBeDisabled();
});

test('Home is one tab of the rail: a panel takes the mark, and Home closes it', async ({ page }) => {
  await page.locator('#rTools').click();
  await expect(page.locator('#rTools')).toHaveClass(/\bon\b/);
  await expect(page.locator('#rHome')).not.toHaveClass(/\bon\b/);
  await page.locator('#rHome').click();
  await expect(page.locator('#panel')).toBeHidden();
  await expect(page.locator('#rHome')).toHaveClass(/\bon\b/);

  // With a document open, Home goes to Home (and stays there); Back returns to the document.
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.locator('#rSettings').click();
  await page.locator('#rHome').click();
  await expect(page.locator('#panel')).toBeHidden();
  await expect(page.locator('#home')).toBeVisible();
  await page.locator('#rHome').click();
  await expect(page.locator('#home')).toBeVisible();
  await page.locator('#homeBack').click();
  await expect(page.locator('.bar')).toBeVisible();
});
