import { expect, test, type Page } from '@playwright/test';
import { fixture, openApp, openPdf, zoomOf } from './helpers';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, fixture('three-pages.pdf'), 3);
});

/** Page point (in PDF points) under a screen position, on the page with original index p. */
const pointOnPage = (page: Page, p: number, x: number, y: number) =>
  page.evaluate(
    ([i, cx, cy]) => {
      const r = document.querySelector<HTMLElement>(`.pg[data-i="${i}"]`)!.getBoundingClientRect();
      const z = parseInt((document.getElementById('zVal') as HTMLInputElement).value, 10) / 100;
      return [(cx! - r.left) / z, (cy! - r.top) / z];
    },
    [p, x, y] as const,
  );

test('Ctrl+scroll zooms around the mouse pointer and updates the percentage', async ({ page }) => {
  const box = (await page.locator('.pg[data-i="0"]').boundingBox())!;
  const x = box.x + 200;
  const y = box.y + 300;
  await page.mouse.move(x, y);
  const [, py0] = await pointOnPage(page, 0, x, y);

  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(1.6);
  const [, py1] = await pointOnPage(page, 0, x, y);
  // While the page is narrower than the window it stays centred, so only the height is anchored.
  expect(Math.abs(py1! - py0!)).toBeLessThan(2);

  await page.keyboard.down('Control');
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeLessThan(1);

  // Pages are drawn sharp again once zooming stops.
  const z = await zoomOf(page);
  await expect
    .poll(() =>
      page.locator('.pg[data-i="0"] > canvas:not(.ink)').evaluate((c: HTMLCanvasElement) => c.width),
    )
    .toBe(Math.floor(500 * z));
});

test('when the page is wider than the window, Ctrl+scroll keeps the point under the pointer', async ({
  page,
}) => {
  // 280%: wide enough to overflow the window now that no sidebar takes width by default.
  await page.locator('#zVal').fill('280');
  await page.locator('#zVal').press('Enter');
  const main = (await page.locator('#main').boundingBox())!;
  const pageBox = (await page.locator('.pg[data-i="0"]').boundingBox())!;
  expect(pageBox.width).toBeGreaterThan(main.width);
  const x = main.x + main.width * 0.7;
  const y = main.y + main.height * 0.5;
  await page.mouse.move(x, y);
  const [px0, py0] = await pointOnPage(page, 0, x, y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(2.85);
  const [px1, py1] = await pointOnPage(page, 0, x, y);
  expect(Math.abs(px1! - px0!)).toBeLessThan(2);
  expect(Math.abs(py1! - py0!)).toBeLessThan(2);
});

test('the zoom box accepts typed values', async ({ page }) => {
  const field = page.locator('#zVal');
  await field.fill('85');
  await field.press('Enter');
  await expect(field).toHaveValue('85%');
  await expect(page.locator('.pg[data-i="0"]')).toHaveCSS('width', '425px');

  await field.fill('abc');
  await field.press('Enter');
  await expect(field).toHaveValue('85%');

  await field.fill('1000%');
  await field.press('Enter');
  await expect(field).toHaveValue('300%');

  await field.fill('120');
  await field.press('Escape');
  await expect(field).toHaveValue('300%');
});

test('a page wider than the window can be scrolled to its left edge', async ({ page }) => {
  await page.locator('#zVal').fill('300');
  await page.locator('#zVal').press('Enter');
  const reach = await page.evaluate(() => {
    const main = document.getElementById('main')!;
    main.scrollLeft = 0;
    const mr = main.getBoundingClientRect();
    const r = document.querySelector('.pg')!.getBoundingClientRect();
    return { overflow: main.scrollWidth > main.clientWidth, leftVisible: r.left >= mr.left };
  });
  expect(reach.overflow).toBe(true);
  expect(reach.leftVisible).toBe(true);
});

test('the bottom bar shows the current page', async ({ page }) => {
  await expect(page.locator('#pgInfo')).toHaveText('Page 1 of 3');
  await page.evaluate(() => {
    const main = document.getElementById('main')!;
    main.scrollTop = main.scrollHeight;
  });
  await expect(page.locator('#pgInfo')).toHaveText('Page 3 of 3');
});
