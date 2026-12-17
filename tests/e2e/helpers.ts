import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InspectRequest, InspectResult } from './types';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
export const fixture = (name: string): string => join(fixtures, name);

export async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  // Each test starts with an empty image library.
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('pdf-studio');
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  });
  await page.reload();
}

export async function openPdf(page: Page, file: string, expectedPages: number): Promise<void> {
  // The Open button is on Home, which a document hides.
  if (await page.locator('#bOpenEmpty').isHidden()) await page.locator('#rHome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#bOpenEmpty').click();
  await (await chooser).setFiles(file);
  await expect(page.locator('.pg')).toHaveCount(expectedPages);
  await expect(page.locator('#toast')).toContainText(`Opened ${expectedPages} page`);
}

/** Tool buttons live in the All tools panel, which starts closed. */
export async function clickTool(page: Page, selector: string): Promise<void> {
  if (await page.locator('#pnl-tools').isHidden()) await page.locator('#rTools').click();
  await page.locator(selector).click();
}

export async function uploadImages(page: Page, files: string[]): Promise<void> {
  await page.setInputFiles('#fImg', files);
  await expect(page.locator('.tile img')).toHaveCount(files.length);
}

/** Current zoom as a number (1.3 = 130%). */
export async function zoomOf(page: Page): Promise<number> {
  return parseInt(await page.locator('#zVal').inputValue(), 10) / 100;
}

export interface ItemBox {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

/** Placed items as unrotated boxes in page points, read from the DOM. */
export async function itemBoxes(page: Page): Promise<ItemBox[]> {
  const z = await zoomOf(page);
  return page.locator('.it').evaluateAll(
    (els, zoom) =>
      els.map((el) => {
        const d = el as HTMLElement;
        const x = parseFloat(d.style.left) / zoom;
        const y = parseFloat(d.style.top) / zoom;
        const w = d.offsetWidth / zoom;
        const h = d.offsetHeight / zoom;
        const pg = d.closest<HTMLElement>('.pg');
        return { page: Number(pg?.dataset.i), x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
      }),
    z,
  );
}

/** Clicks a point given in page points on the page with original index p. */
export async function clickPagePoint(page: Page, p: number, x: number, y: number): Promise<void> {
  const z = await zoomOf(page);
  await page.locator(`.pg[data-i="${p}"]`).click({ position: { x: x * z, y: y * z } });
}

export async function save(page: Page): Promise<Buffer> {
  const download = page.waitForEvent('download');
  await page.locator('#bSave').click();
  const d = await download;
  expect(d.suggestedFilename()).toMatch(/-signed\.pdf$/);
  const path = await d.path();
  return readFileSync(path);
}

export async function inspect(page: Page, bytes: Buffer, req: InspectRequest): Promise<InspectResult> {
  const h = await page.context().newPage();
  await h.goto('/tests/e2e/harness.html');
  await expect(h).toHaveTitle('ready');
  const res = await h.evaluate(
    ([b64, r]) =>
      (
        window as unknown as { inspectPdf: (b: string, q: InspectRequest) => Promise<InspectResult> }
      ).inspectPdf(b64, r),
    [bytes.toString('base64'), req] as const,
  );
  await h.close();
  return res;
}

export const isRed = ([r, g, b]: [number, number, number]): boolean => r > 170 && g < 90 && b < 90;
