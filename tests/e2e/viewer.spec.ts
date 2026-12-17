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

test('find highlights every match and steps through them across pages', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  await page.keyboard.press('Control+f');
  await expect(page.locator('#findQ')).toBeFocused();
  await page.locator('#findQ').fill('ALPHA');
  // "alpha" is on page 1 once, page 2 once, page 3 three times.
  await expect(page.locator('#findCount')).toHaveText('1 of 5');
  await expect(page.locator('.pg[data-i="0"] mark.cur')).toHaveText('alpha');

  await page.locator('#findQ').press('Enter');
  await expect(page.locator('#findCount')).toHaveText('2 of 5');
  await expect(page.locator('.pg[data-i="1"] mark.cur')).toHaveText('alpha');
  await expect(page.locator('#pgInfo')).toHaveText('Page 2 of 3');

  await page.locator('#findQ').press('Shift+Enter');
  await page.locator('#findQ').press('Shift+Enter');
  // Before the first match is the last one.
  await expect(page.locator('#findCount')).toHaveText('5 of 5');
  await expect(page.locator('.pg[data-i="2"] mark.cur')).toHaveText('alpha');
  await expect(page.locator('.pg[data-i="2"] mark')).toHaveCount(3);

  await page.locator('#findQ').fill('nothing like this');
  await expect(page.locator('#findCount')).toHaveText('No matches');
  await expect(page.locator('mark')).toHaveCount(0);

  await page.locator('#findQ').fill('conclusion');
  await expect(page.locator('#findCount')).toHaveText(/of 2$/);
  await page.locator('#findQ').press('Escape');
  await expect(page.locator('#findBar')).toBeHidden();
  await expect(page.locator('mark')).toHaveCount(0);
});

test('find follows page changes', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  await page.locator('#bFind').click();
  await page.locator('#findQ').fill('alpha');
  await expect(page.locator('#findCount')).toHaveText('1 of 5');
  await page.locator('#findClose').click();
  // Deleting page 3 removes its three matches.
  await page.locator('.pg[data-i="2"] [data-a="del"]').click();
  await page.locator('#bFind').click();
  await page.locator('#findQ').fill('alpha');
  await expect(page.locator('#findCount')).toHaveText(/of 2$/);
  await page.locator('#bUndo').click();
  await expect(page.locator('#findCount')).toHaveText(/of 5$/);
});

test('page thumbnails show every page and go to it', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('#rPages').click();
  const thumbs = page.locator('#thumbList .pthumb');
  await expect(thumbs).toHaveCount(10);
  await expect(thumbs.first()).toHaveClass(/cur/);
  await expect(thumbs.first()).toHaveClass(/ready/);
  await thumbs.nth(5).click();
  await expect(page.locator('#pgInfo')).toHaveText('Page 6 of 10');
  await expect(thumbs.nth(5)).toHaveClass(/cur/);

  // Thumbnails follow page changes.
  await page.locator('.pg[data-i="0"] [data-a="del"]').click();
  await expect(thumbs).toHaveCount(9);
  await expect(thumbs.first().locator('.ptn')).toHaveText('1');
});

test('bookmarks open their place in the document', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  await page.locator('#rPages').click();
  await page.locator('#tabMarks').click();
  const marks = page.locator('#markList .mgo');
  await expect(marks).toHaveText(['Chapter one', 'Chapter two', 'Section 2.1']);
  await expect(marks.nth(2)).toBeHidden();
  await page.locator('#markList .mtog[aria-expanded]').click();
  await marks.nth(2).click();
  await expect(page.locator('#pgInfo')).toHaveText('Page 3 of 3');
  await marks.first().click();
  await expect(page.locator('#pgInfo')).toHaveText('Page 1 of 3');
});

test('the Pages panel stays open for the next PDF, and says when there are no bookmarks', async ({
  page,
}) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  await page.locator('#rPages').click();
  await page.locator('#tabMarks').click();
  await page.reload();
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await expect(page.locator('#pnl-pages')).toBeVisible();
  await expect(page.locator('#markList .mnone')).toHaveText('This PDF has no bookmarks.');
  await page.locator('#pnl-pages [data-close]').click();
  await page.reload();
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await expect(page.locator('#pnl-pages')).toBeHidden();
});

test('presentation shows one page at a time and returns to the last one shown', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.locator('#bPresent').click();
  const present = page.locator('#present');
  await expect(present).toBeVisible();
  await expect(page.locator('#presentInfo')).toHaveText('1 / 3');
  await expect(present.locator('canvas')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#presentInfo')).toHaveText('2 / 3');
  await page.keyboard.press('End');
  await expect(page.locator('#presentInfo')).toHaveText('3 / 3');
  await page.keyboard.press('Space');
  await expect(page.locator('#presentInfo')).toHaveText('3 / 3');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#presentInfo')).toHaveText('2 / 3');
  // Keys do not reach the editor while presenting: T would pick the text tool.
  await page.keyboard.press('t');
  await page.keyboard.press('Escape');
  await expect(present).toBeHidden();
  await expect(page.locator('#pgInfo')).toHaveText('Page 2 of 3');
  await expect(page.locator('#annot')).toBeHidden();
});

test('a password-protected PDF asks for its password', async ({ page }) => {
  if (await page.locator('#bOpenEmpty').isHidden()) await page.locator('#rHome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  await (await chooser).setFiles(fixture('password.pdf'));

  const dlg = page.locator('#pwDlg');
  await expect(dlg).toBeVisible();
  await expect(page.locator('#pwErr')).toBeHidden();
  await page.locator('#pwInput').fill('wrong');
  await page.locator('#pwOk').click();
  await expect(page.locator('#pwErr')).toBeVisible();
  await expect(page.locator('#pwInput')).toHaveValue('');

  await page.locator('#pwInput').fill('secret');
  await page.keyboard.press('Enter');
  await expect(dlg).toBeHidden();
  await expect(page.locator('.pg')).toHaveCount(1);
  await expect(textSpan(page, 1, 'Secret page')).toHaveCount(1);

  // qpdf removed the encryption when it opened, so it saves; the copy has no password, and says so.
  await page.locator('#bSave').click();
  await expect(page.locator('#toast')).toContainText('without the password');

  // Its first page is not kept as a Recent thumbnail.
  await page.locator('#rHome').click();
  await expect(page.locator('#recentList li')).toHaveCount(1);
  await expect(page.locator('#recentList .rthumb img')).toHaveCount(0);
});

test('cancelling the password leaves things as they were', async ({ page }) => {
  await openPdf(page, fixture('navigation.pdf'), 3);
  await page.locator('#rHome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  await (await chooser).setFiles(fixture('password.pdf'));
  await expect(page.locator('#pwDlg')).toBeVisible();
  await page.locator('#pwCancel').click();
  await expect(page.locator('#pwDlg')).toBeHidden();
  await expect(page.locator('#toast')).not.toContainText('Could not open');
  await page.locator('#homeBack').click();
  await expect(page.locator('.pg')).toHaveCount(3);
});
