import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickPagePoint, fixture, inspect, isRed, openApp, openPdf, save, uploadImages } from './helpers';

// ten-pages.pdf: page n is 400 + 10n points wide, so a saved page's width says which page it was.
const widthOf = (n: number) => 400 + 10 * n;
const savedOrder = (pages: { w: number }[]) => pages.map((p) => Math.round((p.w - 400) / 10));

const tile = (page: Page, n: number) => page.locator(`#grid .gtile[data-i="${n - 1}"]`);
const tileOrder = (page: Page) =>
  page.locator('#grid .gtile').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.i) + 1));
const selectedNumbers = (page: Page) =>
  page.locator('#grid .gtile.sel .tn').evaluateAll((els) => els.map((e) => Number(e.textContent)));

async function openGrid(page: Page): Promise<void> {
  await page.locator('#vGrid').click();
  await expect(page.locator('#grid')).toBeVisible();
  await expect(page.locator('#pages')).toBeHidden();
  await expect(tile(page, 1)).toHaveClass(/ready/);
}

/** Drags the preview of page `from` (original number) onto the left half of page `onto`. */
async function dragTile(page: Page, from: number, onto: number): Promise<void> {
  const a = (await tile(page, from).locator('.tpg').boundingBox())!;
  const b = (await tile(page, onto).locator('.tpg').boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(b.x + 8, b.y + b.height / 2, { steps: 8 });
  await expect(page.locator('#grid .tmark')).toBeVisible();
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, fixture('ten-pages.pdf'), 10);
});

test('Multi page view shows numbered previews with what was placed on the page', async ({ page }) => {
  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^="red"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await clickPagePoint(page, 0, 150, 200);
  await page.keyboard.press('Escape');
  await expect(page.locator('.it')).toHaveCount(1);

  await openGrid(page);
  await expect(page.locator('#grid .gtile')).toHaveCount(10);
  await expect(page.locator('#grid .gtile .tn')).toHaveText([
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    '10',
  ]);
  await expect(page.locator('#pgInfo')).toHaveText('10 pages');
  await expect(page.locator('#zVal')).toHaveValue('30%');
  // Editing tools are replaced by page actions.
  await expect(page.locator('#tools')).toBeHidden();
  await expect(page.locator('#gridAct')).toBeVisible();

  const redPixels = (n: number) =>
    tile(page, n)
      .locator('canvas')
      .evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let red = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i]! > 170 && d[i + 1]! < 90 && d[i + 2]! < 90) red++;
        return red;
      });
  await expect(tile(page, 2)).toHaveClass(/ready/);
  expect(await redPixels(1)).toBeGreaterThan(100);
  expect(await redPixels(2)).toBe(0);
});

test('pages are selected by click, Ctrl+click, Shift+click, Ctrl+A and typed numbers', async ({ page }) => {
  await openGrid(page);
  await tile(page, 2).click();
  await tile(page, 4).click({ modifiers: ['Control'] });
  expect(await selectedNumbers(page)).toEqual([2, 4]);
  await expect(page.locator('#pgInfo')).toHaveText('10 pages · 2 selected');
  await expect(page.locator('#pgSel')).toHaveValue('2, 4');

  await tile(page, 7).click({ modifiers: ['Shift'] });
  expect(await selectedNumbers(page)).toEqual([4, 5, 6, 7]);
  await tile(page, 5).click({ modifiers: ['Control'] });
  expect(await selectedNumbers(page)).toEqual([4, 6, 7]);

  await page.keyboard.press('Control+a');
  expect(await selectedNumbers(page)).toHaveLength(10);
  await page.keyboard.press('Escape');
  expect(await selectedNumbers(page)).toEqual([]);

  await page.locator('#pgSel').fill('1-3, 9');
  await page.locator('#pgSel').press('Enter');
  expect(await selectedNumbers(page)).toEqual([1, 2, 3, 9]);
  await page.locator('#pgSel').fill('4, 12');
  await page.locator('#pgSel').press('Enter');
  await expect(page.locator('#toast')).toContainText('Pages go from 1 to 10');
  expect(await selectedNumbers(page)).toEqual([1, 2, 3, 9]);
});

test('dragging page 5 to the front saves it first; undo and redo restore the order', async ({ page }) => {
  await openGrid(page);
  await dragTile(page, 5, 1);
  expect(await tileOrder(page)).toEqual([5, 1, 2, 3, 4, 6, 7, 8, 9, 10]);
  await expect(page.locator('#grid .gtile .tn').first()).toHaveText('1');

  await page.keyboard.press('Control+z');
  await expect.poll(() => tileOrder(page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  await page.keyboard.press('Control+y');
  await expect.poll(() => tileOrder(page)).toEqual([5, 1, 2, 3, 4, 6, 7, 8, 9, 10]);

  await page.keyboard.press('Escape'); // clear the selection so Save saves every page
  const res = await inspect(page, await save(page), {});
  expect(savedOrder(res.pages)).toEqual([5, 1, 2, 3, 4, 6, 7, 8, 9, 10]);
  expect(Math.round(res.pages[0]!.w)).toBe(widthOf(5));
});

test('dragging a selection moves the pages together, in their order', async ({ page }) => {
  await openGrid(page);
  await tile(page, 3).click();
  await tile(page, 8).click({ modifiers: ['Control'] });
  await dragTile(page, 8, 2);
  expect(await tileOrder(page)).toEqual([1, 3, 8, 2, 4, 5, 6, 7, 9, 10]);
  expect(await selectedNumbers(page)).toEqual([2, 3]);
});

test('selected pages can be rotated and deleted in one undo step each', async ({ page }) => {
  await openGrid(page);
  await tile(page, 2).click();
  await tile(page, 4).click({ modifiers: ['Control'] });
  await page.locator('#gRot').click();
  await page.locator('#gDel').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(8);
  await expect(page.locator('#toast')).toContainText('2 pages deleted');

  await page.locator('#bUndo').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(10);
  await page.keyboard.press('Escape'); // clear the selection so Save saves every page
  let res = await inspect(page, await save(page), {});
  expect(res.pages[1]!.rotate).toBe(90);
  expect(res.pages[3]!.rotate).toBe(90);
  expect(res.pages[2]!.rotate).toBe(0);

  await page.locator('#bUndo').click();
  await page.keyboard.press('Control+a');
  await expect(page.locator('#gDel')).toBeDisabled();
  await page.keyboard.press('Delete');
  await expect(page.locator('#grid .gtile')).toHaveCount(10);
  await page.keyboard.press('Escape'); // clear the selection so Save saves every page
  res = await inspect(page, await save(page), {});
  expect(res.pages.every((p) => p.rotate === 0)).toBe(true);
});

test('double-clicking a preview opens that page in Single page view', async ({ page }) => {
  await openGrid(page);
  await tile(page, 7).dblclick();
  await expect(page.locator('#pages')).toBeVisible();
  await expect(page.locator('#grid')).toBeHidden();
  await expect(page.locator('#pgInfo')).toHaveText('Page 7 of 10');
  await expect(page.locator('#zVal')).toHaveValue('130%');
  await expect(page.locator('#gridAct')).toBeHidden();
});

test('zoom changes the preview size in Multi page view', async ({ page }) => {
  await openGrid(page);
  const width = async () => (await tile(page, 1).boundingBox())!.width;
  const before = await width();
  await page.locator('#zVal').fill('50');
  await page.locator('#zVal').press('Enter');
  await expect(page.locator('#zVal')).toHaveValue('50%');
  expect(await width()).toBeGreaterThan(before * 1.5);

  const box = (await page.locator('#grid').boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await expect.poll(async () => parseInt(await page.locator('#zVal').inputValue(), 10)).toBeLessThan(50);
  // The editor's own zoom is separate.
  await page.locator('#vSingle').click();
  await expect(page.locator('#zVal')).toHaveValue('130%');
});

/** Clicks Save with pages selected, optionally types a file name, and confirms the dialog. */
async function saveSelected(page: Page, fileName?: string): Promise<{ name: string; bytes: Buffer }> {
  await page.locator('#bSave').click();
  await expect(page.locator('#saveSelDlg')).toBeVisible();
  if (fileName !== undefined) await page.locator('#ssName').fill(fileName);
  const download = page.waitForEvent('download');
  await page.locator('#ssName').press('Enter');
  const d = await download;
  await expect(page.locator('#saveSelDlg')).toBeHidden();
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}

test('with pages selected, Save asks for a name and saves just those pages', async ({ page }) => {
  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^="red"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await clickPagePoint(page, 5, 100, 100);
  await page.keyboard.press('Escape');

  await openGrid(page);
  await expect(page.locator('#bSaveLbl')).toHaveText('Save as');
  await page.locator('#pgSel').fill('4, 6, 9');
  await page.locator('#pgSel').press('Enter');
  await expect(page.locator('#bSaveLbl')).toHaveText('Save 3 pages');

  await page.locator('#bSave').click();
  await expect(page.locator('#ssTitle')).toHaveText('Save selected as new file');
  await expect(page.locator('#ssName')).toHaveValue('ten-pages-pages-4-6-9');
  await expect(page.locator('#ssInfo')).toHaveText('');
  // A name Windows cannot use is refused before saving.
  await page.locator('#ssName').fill('contract: final');
  await expect(page.locator('#ssInfo')).toContainText('cannot contain');
  await expect(page.locator('#ssGo')).toBeDisabled();
  await page.locator('#ssCancel').click();
  await expect(page.locator('#saveSelDlg')).toBeHidden();

  const { name, bytes } = await saveSelected(page, 'Contract pages');
  expect(name).toBe('Contract pages.pdf');
  await expect(page.locator('#toast')).toContainText('Saved 3 pages as Contract pages.pdf');
  const res = await inspect(page, bytes, { scale: 1, samples: [{ page: 1, x: 100, y: 100 }] });
  expect(savedOrder(res.pages)).toEqual([4, 6, 9]);
  expect(isRed(res.samples[0]!.mean)).toBe(true);
  // The open document is unchanged.
  await expect(page.locator('#grid .gtile')).toHaveCount(10);
});

test('selected pages are saved in their current order, with a general name for many pages', async ({
  page,
}) => {
  await openGrid(page);
  await dragTile(page, 9, 1);
  await page.locator('#pgSel').fill('1-6');
  await page.locator('#pgSel').press('Enter');
  const { name, bytes } = await saveSelected(page);
  expect(name).toBe('ten-pages-selected-pages.pdf');
  const res = await inspect(page, bytes, {});
  expect(savedOrder(res.pages)).toEqual([9, 1, 2, 3, 4, 5]);
});

test('with no pages selected, or in Single page view, Save saves the whole document', async ({ page }) => {
  await openGrid(page);
  expect((await inspect(page, await save(page), {})).pages).toHaveLength(10);
  await tile(page, 2).click();
  await page.locator('#vSingle').click();
  await expect(page.locator('#bSaveLbl')).toHaveText('Save as');
  expect((await inspect(page, await save(page), {})).pages).toHaveLength(10);
});
