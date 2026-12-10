import { expect, test, type Page } from '@playwright/test';
import {
  clickPagePoint,
  fixture,
  inspect,
  isRed,
  openApp,
  openPdf,
  save,
  uploadImages,
  zoomOf,
} from './helpers';

const BIG = fixture('generated/pages-300.pdf');
// Pages near the viewport, plus the buffer before they are freed. A4 at 50-130% zoom stays well under this.
const MAX_LIVE_CANVASES = 16;

const liveCanvases = (page: Page) => page.locator('.pg > canvas:not(.ink)').count();
const rendered = (page: Page, p: number) => page.locator(`.pg[data-i="${p}"] > canvas:not(.ink)`);

async function scrollToPage(page: Page, p: number): Promise<void> {
  await page.evaluate((i) => {
    const main = document.getElementById('main')!;
    const el = document.querySelector<HTMLElement>(`.pg[data-i="${i}"]`)!;
    main.scrollTop += el.getBoundingClientRect().top - main.getBoundingClientRect().top - 60;
  }, p);
}

/** Index of the page at the top of the visible area. */
const topPage = (page: Page) =>
  page.evaluate(() => {
    const top = document.querySelector('.bar')!.getBoundingClientRect().bottom;
    const el = [...document.querySelectorAll<HTMLElement>('.pg')].find(
      (e) => e.getBoundingClientRect().bottom > top,
    );
    return Number(el?.dataset.i);
  });

// One at a time: these tests measure timing.
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('a 300-page PDF opens quickly and only renders pages near the viewport', async ({ page }) => {
  const t0 = Date.now();
  await openPdf(page, BIG, 300);
  await expect(rendered(page, 0)).toHaveCount(1);
  const openMs = Date.now() - t0;
  console.log(`300 pages: first page visible after ${openMs} ms`);
  expect(openMs).toBeLessThan(8000);
  expect(await liveCanvases(page)).toBeLessThanOrEqual(MAX_LIVE_CANVASES);
  await expect(page.locator('.pg .pn').last()).toHaveText('Page 300 of 300');

  // Jump to the middle: those pages render and the first pages are freed.
  await scrollToPage(page, 150);
  await expect(rendered(page, 150)).toHaveCount(1);
  await expect(rendered(page, 0)).toHaveCount(0);
  expect(await liveCanvases(page)).toBeLessThanOrEqual(MAX_LIVE_CANVASES);

  // Zoom keeps the same page at the top and re-renders at the new size.
  const before = await topPage(page);
  await page.locator('#zIn').click();
  await page.locator('#zIn').click();
  expect(await topPage(page)).toBe(before);
  const z = await zoomOf(page);
  // The canvas bitmap is replaced by one rendered at the new zoom (device pixel ratio is 1 in these tests).
  await expect
    .poll(async () =>
      Math.abs((await rendered(page, before).evaluate((c: HTMLCanvasElement) => c.width)) - 595 * z),
    )
    .toBeLessThan(2);
  expect(await liveCanvases(page)).toBeLessThanOrEqual(MAX_LIVE_CANVASES);

  await page.locator('#zOut').click();
  await page.locator('#zOut').click();
  await page.locator('#zOut').click();
  await page.locator('#zOut').click();
  expect(await topPage(page)).toBe(before);
  expect(await liveCanvases(page)).toBeLessThanOrEqual(MAX_LIVE_CANVASES);
});

test('scrolling through 300 pages stays responsive', async ({ page }) => {
  // Scrolls about 750 frames; without a GPU (e.g. CI) that alone can take close to a minute.
  test.setTimeout(120_000);
  await openPdf(page, BIG, 300);
  await expect(rendered(page, 0)).toHaveCount(1);
  const stats = await page.evaluate(async () => {
    const main = document.getElementById('main')!;
    let worst = 0;
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) worst = Math.max(worst, e.duration);
    });
    obs.observe({ type: 'longtask', buffered: false });
    const step = main.clientHeight / 2;
    const gaps: number[] = [];
    let prev = performance.now();
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    // Scroll the whole document fast: half a screen per frame.
    for (let last = -1; main.scrollTop > last;) {
      last = main.scrollTop;
      main.scrollTop += step;
      await frame();
      const now = performance.now();
      gaps.push(now - prev);
      prev = now;
    }
    await new Promise((r) => setTimeout(r, 500));
    obs.disconnect();
    gaps.sort((a, b) => a - b);
    return {
      worst,
      frames: gaps.length,
      median: gaps[Math.floor(gaps.length / 2)]!,
      p95: gaps[Math.floor(gaps.length * 0.95)]!,
    };
  });
  console.log(
    `scrolling 300 pages: ${stats.frames} frames, median ${stats.median.toFixed(1)} ms, ` +
      `95th percentile ${stats.p95.toFixed(1)} ms, longest task ${Math.round(stats.worst)} ms`,
  );
  expect(stats.worst).toBeLessThan(250);
  await expect(rendered(page, 299)).toHaveCount(1);
  expect(await liveCanvases(page)).toBeLessThanOrEqual(MAX_LIVE_CANVASES);
});

test('items on a far page are kept and saved', async ({ page }) => {
  await openPdf(page, BIG, 300);
  await uploadImages(page, [fixture('red.png')]);
  await page.locator('.tile[title^="red"]').click();
  await expect(page.locator('.tile.act')).toHaveCount(1);
  await scrollToPage(page, 200);
  await expect(rendered(page, 200)).toHaveCount(1);
  await clickPagePoint(page, 200, 300, 400);
  await page.keyboard.press('Escape');
  // Scroll away and back: the page is freed and re-rendered, the item stays.
  await scrollToPage(page, 0);
  await expect(rendered(page, 200)).toHaveCount(0);
  await expect(page.locator('.pg[data-i="200"] .it')).toHaveCount(1);
  await scrollToPage(page, 200);
  await expect(rendered(page, 200)).toHaveCount(1);

  const res = await inspect(page, await save(page), {
    scale: 1,
    samples: [
      { page: 200, x: 300, y: 400 },
      { page: 199, x: 300, y: 400 },
    ],
  });
  expect(res.pages).toHaveLength(300);
  expect(isRed(res.samples[0]!.mean)).toBe(true);
  expect(isRed(res.samples[1]!.mean)).toBe(false);
});

test('Multi page view of 300 pages only draws previews near the viewport', async ({ page }) => {
  await openPdf(page, BIG, 300);
  await page.locator('#vGrid').click();
  await expect(page.locator('#grid .gtile')).toHaveCount(300);
  await expect(page.locator('#grid .gtile[data-i="0"]')).toHaveClass(/ready/);
  const previews = () => page.locator('#grid .tpg canvas').count();
  // About 15 are visible at 30%; the rest of the 300 must not be drawn.
  expect(await previews()).toBeLessThan(100);

  await page.evaluate(() => {
    const main = document.getElementById('main')!;
    main.scrollTop = main.scrollHeight;
  });
  await expect(page.locator('#grid .gtile[data-i="299"]')).toHaveClass(/ready/);
  await expect(page.locator('#grid .gtile[data-i="0"]')).not.toHaveClass(/ready/);
  expect(await previews()).toBeLessThan(100);
});

test('the text check of 300 pages runs in the background and ends as a text PDF', async ({ page }) => {
  await openPdf(page, BIG, 300);
  // Pages are usable while the check runs; the label settles once every page is checked.
  await expect(rendered(page, 0)).toHaveCount(1);
  await expect(page.locator('#docKind')).toHaveText('Text PDF', { timeout: 15000 });
  await expect(page.locator('#docKind')).not.toHaveClass(/checking/);
  await expect(page.locator('#tWord')).toBeEnabled();
  await expect(page.locator('#tExcel')).not.toHaveClass(/checking/);
});
