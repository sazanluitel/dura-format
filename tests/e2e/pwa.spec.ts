import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { fixture, openPdf, clickTool } from './helpers';

// The production build the pwa project serves (see playwright.config.ts).
const SW_FILE = 'node_modules/.e2e-dist/sw.js';
let restoreSw: (() => void) | null = null;

// One at a time: the update test changes a file every other test is served.
test.describe.configure({ mode: 'serial' });

// The preview server sends the production Content-Security-Policy; anything it blocks fails the test.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
});

test.afterEach(async ({ page }) => {
  restoreSw?.();
  restoreSw = null;
  const blocked = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
  expect(blocked, 'Content-Security-Policy violations').toEqual([]);
});

interface Manifest {
  name: string;
  start_url: string;
  display: string;
  icons: { src: string; sizes: string; purpose?: string }[];
  file_handlers: { action: string; accept: Record<string, string[]> }[];
}

/** Loads the app and waits until the service worker has cached everything and controls the page. */
async function installOffline(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, { timeout: 30_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
}

test('the manifest makes the app installable and a PDF handler', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const res = await request.get(new URL(href!, page.url()).href);
  expect(res.ok()).toBe(true);
  const m = (await res.json()) as Manifest;
  expect(m.name).toBe('Dura Format');
  expect(m.display).toBe('standalone');
  expect(m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
  expect(m.file_handlers[0]!.accept['application/pdf']).toEqual(['.pdf']);
  for (const icon of m.icons) {
    const r = await request.get(new URL(icon.src, res.url()).href);
    expect(r.ok(), icon.src).toBe(true);
    expect(r.headers()['content-type']).toMatch(/^image\//);
  }
  await expect(page).toHaveTitle('Dura Format');
  // The default-PDF-app question belongs to the Windows desktop app only.
  await expect(page.locator('#defaultAsk')).toBeHidden();
});

test('works offline after the first visit: opens, shows and converts a PDF', async ({ page, context }) => {
  await installOffline(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#bOpenEmpty')).toBeVisible();
  await openPdf(page, fixture('text-table.pdf'), 2);
  await expect(page.locator('.pg[data-i="0"].ready')).toHaveCount(1);
  await expect(page.locator('#docKind')).toHaveText('Text PDF');
  // The Word converter is loaded only when used, so this proves lazily loaded code is cached too.
  const download = page.waitForEvent('download');
  await clickTool(page, '#tWord');
  expect((await download).suggestedFilename()).toBe('text-table.docx');
  await expect(page.locator('#update')).toBeHidden();
});

test('a new version waits for the user, then Restart switches to it', async ({ page }) => {
  await installOffline(page);
  const firstCache = await page.evaluate(async () => (await caches.keys()).join());
  // Deploy a "new build": same files, a service worker with a new cache version. Playwright cannot route
  // a service worker's own script, so the file on the test server is changed (and put back afterwards).
  const sw = readFileSync(SW_FILE, 'utf8');
  const next = sw.replace(/const VERSION = "([0-9a-f]+)"/, 'const VERSION = "$1ff"');
  expect(next).not.toBe(sw);
  writeFileSync(SW_FILE, next);
  restoreSw = () => writeFileSync(SW_FILE, sw);
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
  await expect(page.locator('#update')).toBeVisible();
  await expect(page.locator('#update')).toContainText('A new version of Dura Format is ready');

  await openPdf(page, fixture('three-pages.pdf'), 3);
  await page.locator('.pg[data-i="0"] .ptools button[data-a="rot"]').click();
  await page.locator('#updateGo').click();
  // Unsaved work: asked first; Cancel keeps everything as it was.
  await expect(page.locator('#confirmDlg')).toBeVisible();
  await page.locator('#cfCancel').click();
  await expect(page.locator('.pg')).toHaveCount(3);

  await page.locator('#updateGo').click();
  await page.locator('#cfOk').click();
  await page.waitForURL('**/*');
  await expect(page.locator('#bOpenEmpty')).toBeVisible();
  await expect(page.locator('#update')).toBeHidden();
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).join())).not.toBe(firstCache);
});
