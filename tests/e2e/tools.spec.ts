import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickPagePoint, fixture, inspect, isRed, openApp, openPdf, save, uploadImages } from './helpers';

const sizes = (pages: { w: number; h: number }[]) => pages.map((p) => [Math.round(p.w), Math.round(p.h)]);
const THREE = [
  [500, 700],
  [520, 720],
  [540, 740],
];
const LANDSCAPE = [
  [800, 450],
  [820, 460],
];

async function pickFiles(page: Page, button: string, files: string[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator(button).click();
  const c = await chooser;
  if (files.length > 1) expect(c.isMultiple()).toBe(true);
  await c.setFiles(files);
}

/** Collects `count` downloads started by `action`. */
async function downloads(page: Page, count: number, action: () => Promise<void>): Promise<Download[]> {
  const got: Download[] = [];
  const done = new Promise<void>((resolve) => {
    page.on('download', (d) => {
      got.push(d);
      if (got.length === count) resolve();
    });
  });
  await action();
  await done;
  return got;
}

async function pageCounts(page: Page, files: Download[]): Promise<number[]> {
  const out: number[] = [];
  for (const d of files) out.push((await inspect(page, readFileSync(await d.path()), {})).pages.length);
  return out;
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('Merge with nothing open opens the files as one document in Multi page view', async ({ page }) => {
  await pickFiles(page, '#tMerge', [fixture('three-pages.pdf'), fixture('two-landscape.pdf')]);
  await expect(page.locator('#toast')).toContainText('Opened 5 pages from 2 files');
  await expect(page.locator('#grid')).toBeVisible();
  await expect(page.locator('#grid .gtile')).toHaveCount(5);

  const res = await inspect(page, await save(page), {});
  expect(sizes(res.pages)).toEqual([...THREE, ...LANDSCAPE]);
});

test('Merge into an open document adds pages at the end; they can be moved, signed and undone', async ({
  page,
}) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await pickFiles(page, '#tMerge', [fixture('two-landscape.pdf')]);
  await expect(page.locator('#toast')).toContainText('Added 2 pages');
  await expect(page.locator('#grid .gtile')).toHaveCount(5);
  await expect(page.locator('#pgInfo')).toHaveText('5 pages · 2 selected');

  // Put the first merged page in front, then stamp it in the editor.
  const from = (await page.locator('#grid .gtile[data-i="3"] .tpg').boundingBox())!;
  const to = (await page.locator('#grid .gtile[data-i="0"] .tpg').boundingBox())!;
  await page.locator('#grid .gtile[data-i="3"]').click();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x + 5, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.locator('#grid .gtile[data-i="3"]').dblclick();
  await expect(page.locator('#pgInfo')).toHaveText('Page 1 of 5');

  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^=\"red\"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await clickPagePoint(page, 3, 400, 200);
  await page.keyboard.press('Escape');

  const res = await inspect(page, await save(page), { scale: 1, samples: [{ page: 0, x: 400, y: 200 }] });
  expect(sizes(res.pages)).toEqual([LANDSCAPE[0], ...THREE, LANDSCAPE[1]]);
  expect(isRed(res.samples[0]!.mean)).toBe(true);

  // Undo the stamp, the move and the merge.
  for (let i = 0; i < 3; i++) await page.locator('#bUndo').click();
  await expect(page.locator('.pg')).toHaveCount(3);
  await page.locator('#bRedo').click();
  await expect(page.locator('.pg')).toHaveCount(5);
});

test('Split every 3 pages saves one file per part', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('#tSplit').click();
  await expect(page.locator('#splitDlg')).toBeVisible();
  await expect(page.locator('#splitCount')).toHaveText('This document has 10 pages.');
  await page.locator('#splitN').fill('3');
  await expect(page.locator('#splitInfo')).toHaveText('Makes 4 files: pages 1-3 | 4-6 | 7-9 | 10');

  const files = await downloads(page, 4, () => page.locator('#splitGo').click());
  expect(files.map((d) => d.suggestedFilename()).sort()).toEqual([
    'ten-pages-part-1.pdf',
    'ten-pages-part-2.pdf',
    'ten-pages-part-3.pdf',
    'ten-pages-part-4.pdf',
  ]);
  files.sort((a, b) => a.suggestedFilename().localeCompare(b.suggestedFilename()));
  expect(await pageCounts(page, files)).toEqual([3, 3, 3, 1]);
  await expect(page.locator('#toast')).toContainText('Saved 4 files');
  // The open document is unchanged.
  await expect(page.locator('.pg')).toHaveCount(10);
});

test('Split by ranges follows the current page order and checks the input', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('.pg[data-i="1"] [data-a="up"]').click();
  await page.locator('#tSplit').click();
  await page.locator('#splitR').fill('1-2, 11');
  await expect(page.locator('#splitRanges')).toBeChecked();
  await expect(page.locator('#splitInfo')).toHaveText('Pages go from 1 to 10');
  await expect(page.locator('#splitGo')).toBeDisabled();

  await page.locator('#splitR').fill('1-2, 9-10');
  await expect(page.locator('#splitGo')).toBeEnabled();
  const files = await downloads(page, 2, () => page.locator('#splitGo').click());
  files.sort((a, b) => a.suggestedFilename().localeCompare(b.suggestedFilename()));
  const first = await inspect(page, readFileSync(await files[0]!.path()), {});
  // Page 2 was moved up, so the first part is pages 2 and 1 of the file.
  expect(sizes(first.pages)).toEqual([
    [420, 600],
    [410, 600],
  ]);
});

test('Extract pages and Rearrange open the Multi page view', async ({ page }) => {
  await openPdf(page, fixture('ten-pages.pdf'), 10);
  await page.locator('#tExtract').click();
  await expect(page.locator('#grid')).toBeVisible();
  await expect(page.locator('#pgSel')).toBeFocused();
  await page.locator('#vSingle').click();
  await page.locator('#tArrange').click();
  await expect(page.locator('#grid')).toBeVisible();
  await expect(page.locator('#toast')).toContainText('Drag pages');
});

test('a tool asks for a PDF first when none is open', async ({ page }) => {
  await pickFiles(page, '#tSplit', [fixture('three-pages.pdf')]);
  await expect(page.locator('#splitDlg')).toBeVisible();
  await expect(page.locator('#splitCount')).toHaveText('This document has 3 pages.');
  await page.locator('#splitCancel').click();
  await expect(page.locator('#splitDlg')).toBeHidden();
});
