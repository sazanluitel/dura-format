import { expect, test } from '@playwright/test';
import {
  clickPagePoint,
  fixture,
  inspect,
  isRed,
  itemBoxes,
  openApp,
  openPdf,
  save,
  uploadImages,
  zoomOf,
} from './helpers';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('places, resizes and rotates images, and the saved PDF matches the screen', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await uploadImages(page, [fixture('red.png'), fixture('blue-margin.png')]);

  // Transparent margins are trimmed: 160 x 60 px of blue gives 40 x 15 mm.
  await page.locator('.tile[title^="blue-margin"]').click();
  await expect(page.locator('#iw')).toHaveValue('40');
  await expect(page.locator('#ih')).toHaveValue('15');
  await page.keyboard.press('Escape');
  await expect(page.locator('.tile.act')).toHaveCount(0);

  // Double-click keeps the image active for several placements.
  await page.locator('.tile[title^="red"]').dblclick();
  await expect(page.locator('.tile.act.keep')).toHaveCount(1);
  await clickPagePoint(page, 0, 150, 200);
  await clickPagePoint(page, 1, 200, 300);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pages.placing')).toHaveCount(0);
  await expect(page.locator('.it')).toHaveCount(2);

  // Resize the copy on page 2 from its bottom-right corner.
  const z = await zoomOf(page);
  const onPage2 = page.locator('.pg[data-i="1"] .it');
  await onPage2.click();
  const handle = onPage2.locator('.hd[data-c="1,1"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 40 * z, hb.y + 25 * z, { steps: 5 });
  await page.mouse.up();

  // Rotate the copy on page 1 by 30 degrees (Shift+] is 15 degrees).
  await page.locator('.pg[data-i="0"] .it').click();
  await page.keyboard.press('Shift+BracketRight');
  await page.keyboard.press('Shift+BracketRight');
  await expect(page.locator('.pg[data-i="0"] .it')).toHaveAttribute('style', /rotate\(30deg\)/);
  await page.waitForTimeout(500);

  const boxes = await itemBoxes(page);
  const a = boxes.find((b) => b.page === 0)!;
  const b = boxes.find((b) => b.page === 1)!;
  expect(b.w).toBeGreaterThan(a.w + 30);

  const s = a.w / 2;
  const t = (30 * Math.PI) / 180;
  // A point inside the rotated square but outside the unrotated one.
  const rx = a.cx + 0.9 * s * (Math.cos(t) - Math.sin(t));
  const ry = a.cy + 0.9 * s * (Math.sin(t) + Math.cos(t));
  expect(ry).toBeGreaterThan(a.y + a.h);

  const bytes = await save(page);
  const res = await inspect(page, bytes, {
    samples: [
      { page: 0, x: a.cx, y: a.cy },
      { page: 0, x: rx, y: ry },
      { page: 1, x: b.cx, y: b.cy },
      { page: 1, x: b.x + b.w - 4, y: b.y + b.h - 4 },
      { page: 1, x: b.x + b.w + 6, y: b.cy },
      { page: 2, x: b.cx, y: b.cy },
    ],
  });
  expect(res.pages).toHaveLength(3);
  const [c1, c1r, c2, c2corner, c2outside, c3] = res.samples.map((x) => x.mean);
  expect(isRed(c1!)).toBe(true);
  expect(isRed(c1r!)).toBe(true);
  expect(isRed(c2!)).toBe(true);
  expect(isRed(c2corner!)).toBe(true);
  expect(isRed(c2outside!)).toBe(false);
  expect(isRed(c3!)).toBe(false);
});

test('rotating a page turns its image and pen stroke with it', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^=\"red\"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await clickPagePoint(page, 0, 120, 160);
  await page.keyboard.press('Escape');

  await page.keyboard.press('p');
  const z = await zoomOf(page);
  const pb = (await page.locator('.pg[data-i="0"]').boundingBox())!;
  const y = 450;
  await page.mouse.move(pb.x + 80 * z, pb.y + y * z);
  await page.mouse.down();
  await page.mouse.move(pb.x + 160 * z, pb.y + y * z, { steps: 8 });
  await page.mouse.move(pb.x + 240 * z, pb.y + y * z, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press('v');

  await page.locator('.pg[data-i="0"] [data-a="rot"]').click();
  await expect(page.locator('.pg[data-i="0"]')).toHaveCSS('width', `${Math.round(700 * z * 100) / 100}px`);
  const [item] = await itemBoxes(page);
  // Page 1 was 500 x 700; after turning clockwise (x, y) -> (700 - y, x).
  expect(item!.cx).toBeCloseTo(700 - 160, 0);
  expect(item!.cy).toBeCloseTo(120, 0);

  const bytes = await save(page);
  const res = await inspect(page, bytes, {
    samples: [
      { page: 0, x: item!.cx, y: item!.cy },
      { page: 0, x: 700 - y, y: 160, radius: 4 },
      { page: 0, x: 700 - y + 30, y: 160, radius: 4 },
    ],
  });
  expect(res.pages[0]!.rotate).toBe(90);
  expect(res.pages[1]!.rotate).toBe(0);
  expect(res.pages[0]!.w).toBeCloseTo(700);
  expect(isRed(res.samples[0]!.mean)).toBe(true);
  expect(res.samples[1]!.minLum).toBeLessThan(80);
  expect(res.samples[2]!.minLum).toBeGreaterThan(200);
});

test('moving, deleting, undoing and redoing pages gives the right saved order', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.locator('.pg[data-i="1"] [data-a="up"]').click();
  await expect(page.locator('.pg').first()).toHaveAttribute('data-i', '1');
  await page.locator('.pg[data-i="2"] [data-a="del"]').click();
  await expect(page.locator('.pg')).toHaveCount(2);
  await page.locator('#bUndo').click();
  await expect(page.locator('.pg')).toHaveCount(3);
  await page.keyboard.press('Control+y');
  await expect(page.locator('.pg')).toHaveCount(2);
  await expect(page.locator('.pg .pn').nth(1)).toHaveText('Page 2 of 2');
  await expect(page.locator('.pg').nth(0).locator('[data-a="up"]')).toBeDisabled();
  await expect(page.locator('.pg').nth(1).locator('[data-a="down"]')).toBeDisabled();

  const res = await inspect(page, await save(page), {});
  expect(res.pages.map((p) => [Math.round(p.w), Math.round(p.h)])).toEqual([
    [520, 720],
    [500, 700],
  ]);
});

test('Nepali text appears in the saved PDF', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.keyboard.press('t');
  await clickPagePoint(page, 0, 100, 200);
  await page.keyboard.type('नमस्ते');
  await clickPagePoint(page, 0, 400, 600);
  await expect(page.locator('.tc')).toHaveText('नमस्ते');
  const [box] = await itemBoxes(page);
  const res = await inspect(page, await save(page), {
    regions: [
      { page: 0, x: box!.x, y: box!.y, w: box!.w, h: box!.h },
      { page: 0, x: box!.x, y: box!.y + 150, w: box!.w, h: box!.h },
    ],
  });
  expect(res.regions[0]).toBeGreaterThan(100);
  expect(res.regions[1]).toBe(0);
});

test('a click on a page places the carried image once; right-click places the last used again', async ({
  page,
}) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await uploadImages(page, [fixture('red.png'), fixture('blue-margin.png')]);
  // Uploading does not make an image active; only clicking it does.
  await expect(page.locator('.tile.act')).toHaveCount(0);
  await page.locator('.tile[title^="red"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await clickPagePoint(page, 0, 150, 150);
  await expect(page.locator('.it')).toHaveCount(1);
  await expect(page.locator('.tile.act')).toHaveCount(0);
  await expect(page.locator('#pages.placing')).toHaveCount(0);

  // A second left click does not place again.
  await clickPagePoint(page, 0, 300, 400);
  await expect(page.locator('.it')).toHaveCount(1);

  const z = await zoomOf(page);
  await page.locator('.pg[data-i="1"]').click({ button: 'right', position: { x: 200 * z, y: 300 * z } });
  await expect(page.locator('.pg[data-i="1"] .it img')).toHaveCount(1);
  await expect(page.locator('.tile.act')).toHaveCount(0);

  // Choosing another image makes it the last used one.
  await page.locator('.tile[title^="blue-margin"]').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tile.act')).toHaveCount(0);
  await page.locator('.pg[data-i="2"]').click({ button: 'right', position: { x: 200 * z, y: 300 * z } });
  const placed = await itemBoxes(page);
  const onPage3 = placed.find((b) => b.page === 2)!;
  // blue-margin is 40 x 15 mm (113 x 43 pt), red is 40 x 40 mm.
  expect(onPage3.w / onPage3.h).toBeGreaterThan(2);
  await expect(page.locator('.it')).toHaveCount(3);
});

test('double-click on a library image keeps it active until Esc', async ({ page }) => {
  await openPdf(page, fixture('three-pages.pdf'), 3);
  await uploadImages(page, [fixture('red.png'), fixture('blue-margin.png')]);
  await page.locator('.tile[title^="red"]').dblclick();
  await expect(page.locator('.tile.act.keep')).toHaveCount(1);
  await clickPagePoint(page, 0, 150, 150);
  await clickPagePoint(page, 0, 350, 450);
  await clickPagePoint(page, 1, 200, 300);
  await expect(page.locator('.it')).toHaveCount(3);
  await expect(page.locator('.tile.act.keep')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.tile.act')).toHaveCount(0);
  await clickPagePoint(page, 2, 200, 300);
  await expect(page.locator('.it')).toHaveCount(3);
});
