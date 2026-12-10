import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fixture, openApp } from './helpers';

/**
 * Stands in for Chrome's launch queue (file handling of an installed PWA), which a test cannot fill: the
 * app's consumer is kept so the test can hand it files as the OS would.
 */
async function fakeLaunchQueue(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __launch: (p: unknown) => void };
    // Chrome has a real, read-only launchQueue (empty when not launched with files), so replace it.
    Object.defineProperty(window, 'launchQueue', {
      configurable: true,
      value: {
        setConsumer(fn: (p: unknown) => void) {
          w.__launch = fn;
        },
      },
    });
  });
}

async function launchWith(page: Page, files: string[]): Promise<void> {
  const payload = files.map((f) => ({
    name: f.split(/[\\/]/).pop()!,
    b64: readFileSync(fixture(f)).toString('base64'),
  }));
  await page.waitForFunction(() => '__launch' in window);
  await page.evaluate((list) => {
    const handles = list.map(({ name, b64 }) => ({
      kind: 'file',
      name,
      getFile: async () =>
        new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' }),
    }));
    (window as unknown as { __launch: (p: unknown) => void }).__launch({ files: handles });
  }, payload);
}

test.beforeEach(async ({ page }) => {
  await fakeLaunchQueue(page);
  await openApp(page);
});

test('a PDF opened from the system opens in the app', async ({ page }) => {
  await launchWith(page, ['three-pages.pdf']);
  await expect(page.locator('#toast')).toContainText('Opened 3 pages');
});

test('several PDFs opened together become one document', async ({ page }) => {
  await launchWith(page, ['three-pages.pdf', 'two-landscape.pdf']);
  await expect(page.locator('#toast')).toContainText('Opened 5 pages from 2 files');
});

test('opening another PDF asks first when the open one has unsaved changes', async ({ page }) => {
  await launchWith(page, ['three-pages.pdf']);
  await expect(page.locator('#toast')).toContainText('Opened 3 pages');
  // No changes yet: replaced without a question.
  await launchWith(page, ['ten-pages.pdf']);
  await expect(page.locator('#toast')).toContainText('Opened 10 pages');

  await page.locator('.pg[data-i="0"] .ptools button[data-a="rot"]').click();
  await launchWith(page, ['three-pages.pdf']);
  const dlg = page.locator('#confirmDlg');
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Open three-pages.pdf?');
  await page.locator('#cfCancel').click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('.pg')).toHaveCount(10);

  await launchWith(page, ['three-pages.pdf']);
  await page.locator('#cfOk').click();
  await expect(page.locator('.pg')).toHaveCount(3);
});

test('a saved document opens another PDF without asking', async ({ page }) => {
  await launchWith(page, ['three-pages.pdf']);
  await expect(page.locator('#toast')).toContainText('Opened 3 pages');
  await page.locator('.pg[data-i="0"] .ptools button[data-a="rot"]').click();
  const download = page.waitForEvent('download');
  await page.locator('#bSave').click();
  await download;
  await launchWith(page, ['ten-pages.pdf']);
  await expect(page.locator('.pg')).toHaveCount(10);
  await expect(page.locator('#confirmDlg')).toBeHidden();
});
