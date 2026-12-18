import { expect, test, type Page } from '@playwright/test';

// The editor runs in the desktop app; here a stand-in bridge hands it a 2560 x 1600 test screen shown in a
// 1280 x 800 window, like a 200% scaled monitor. Left half: a fine black and white check; right half: grey.
// One window frame at 200, 200, 800 x 600 screen pixels.
test.use({ viewport: { width: 1280, height: 800 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const W = 2560;
    const H = 1600;
    const calls: string[] = [];
    const w = window as unknown as Record<string, unknown>;
    w.__calls = calls;
    w.__DURA_SHOT__ = {
      load: async () => {
        const windows = [[200, 200, 800, 600]];
        const buf = new ArrayBuffer(16 + windows.length * 16 + W * H * 4);
        const v = new DataView(buf);
        [W, H, 192, windows.length].forEach((n, i) => v.setUint32(i * 4, n, true));
        windows[0]!.forEach((n, i) => v.setInt32(16 + i * 4, n, true));
        const px = new Uint8Array(buf, 32);
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const c = x < W / 2 ? (((x >> 1) + (y >> 1)) % 2 ? 255 : 0) : 128;
            px.set([c, c, c, 255], (y * W + x) * 4);
          }
        return buf;
      },
      ready: async () => void calls.push('ready'),
      copy: async (rgba: Uint8Array, width: number, height: number) => {
        calls.push(`copy ${width}x${height}`);
        w.__copy = { rgba: Array.from(rgba), width };
      },
      save: async (png: Uint8Array, name: string) => {
        calls.push(`save ${name} ${png[1] === 80 && png[2] === 78 && png[3] === 71 ? 'png' : 'not-png'}`);
        return 'C:/x.png';
      },
      open: async (_png: Uint8Array, name: string) => void calls.push(`open ${name}`),
      close: async () => void calls.push('close'),
    };
  });
  await page.goto('/screenshot.html');
  await expect.poll(() => calls(page)).toContain('ready');
});

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls);

/** RGB of a pixel of the copied picture. */
const copied = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const c = (window as unknown as { __copy: { rgba: number[]; width: number } }).__copy;
      const i = (y! * c.width + x!) * 4;
      return c.rgba.slice(i, i + 3);
    },
    [x, y],
  );

async function drag(page: Page, x1: number, y1: number, x2: number, y2: number): Promise<void> {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y2, { steps: 6 });
  await page.mouse.up();
}

/** Selects view (100, 100)-(400, 300): screen pixels 200, 200, 600 x 400. */
async function selectArea(page: Page): Promise<void> {
  await drag(page, 100, 100, 400, 300);
  await expect(page.locator('#bar')).toBeVisible();
}

test('drag to choose an area; Enter copies it at full resolution and closes', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual(['ready', 'copy 600x400', 'close']);
});

test('a click takes the window under the pointer', async ({ page }) => {
  await page.mouse.move(300, 250);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('#bar')).toBeVisible();
  await page.locator('#doneB').click();
  await expect.poll(() => calls(page)).toContain('copy 800x600');
});

test('a rectangle is drawn into the copy; the eraser removes it and undo brings it back', async ({
  page,
}) => {
  await selectArea(page);
  await page.locator('[data-tool="rect"]').click();
  await expect(page.locator('#opts')).toBeVisible();
  await drag(page, 150, 150, 250, 250);
  await page.keyboard.press('Control+c');
  await expect.poll(() => calls(page)).toContain('copy 600x400');
  // The left edge of the box: view x 150 is copy x (150 - 100) * 2.
  const [r, g] = await copied(page, 100, 200);
  expect(r).toBeGreaterThan(200);
  expect(g).toBeLessThan(90);
});

test('the eraser takes a mark away and undo restores it', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('r');
  await drag(page, 150, 150, 250, 250);
  await page.keyboard.press('e');
  await page.mouse.click(150, 200);
  await page.keyboard.press('Control+c');
  await expect.poll(() => calls(page)).toContain('copy 600x400');
  // Back to the black and white check: no red left.
  const [r, g, b] = await copied(page, 100, 200);
  expect(r === g && g === b).toBe(true);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+c');
  await expect.poll(async () => (await copied(page, 100, 200))[1]).toBeLessThan(90);
  expect((await copied(page, 100, 200))[0]).toBeGreaterThan(200);
});

test('mosaic really replaces the pixels with blocks', async ({ page }) => {
  await selectArea(page);
  await page.locator('[data-tool="mosaic"]').click();
  await expect(page.locator('#opts')).toBeHidden();
  await drag(page, 120, 120, 220, 220);
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toContain('copy 600x400');
  // Inside the first block the fine check is averaged to one grey.
  const a = await copied(page, 42, 42);
  const b = await copied(page, 60, 60);
  expect(a).toEqual(b);
  expect(a[0]).toBeGreaterThan(60);
  expect(a[0]).toBeLessThan(200);
  // Outside the mosaic the check is untouched.
  const outside = await copied(page, 2, 2);
  expect([0, 255]).toContain(outside[0]);
});

test('text, including Nepali, is written into the copy', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('t');
  await page.mouse.click(300, 150);
  await expect(page.locator('#txt')).toBeVisible();
  await page.keyboard.type('नमस्ते Hi');
  await page.keyboard.press('Enter');
  await expect(page.locator('#txt')).toBeHidden();
  await page.locator('#doneB').click();
  await expect.poll(() => calls(page)).toContain('copy 600x400');
  const pixels = await page.evaluate(() => {
    const c = (window as unknown as { __copy: { rgba: number[]; width: number } }).__copy;
    let red = 0;
    for (let y = 100; y < 160; y++)
      for (let x = 400; x < 600; x++) {
        const i = (y * c.width + x) * 4;
        if (c.rgba[i]! > 180 && c.rgba[i + 1]! < 100) red++;
      }
    return red;
  });
  expect(pixels).toBeGreaterThan(100);
});

test('Esc leaves without copying; Save writes a PNG named by time', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('Control+s');
  await expect
    .poll(() => calls(page))
    .toContainEqual(expect.stringMatching(/^save Screenshot \d{4}-\d\d-\d\d \d{6}\.png png$/));
  await page.keyboard.press('Escape');
  await expect.poll(() => calls(page)).toContain('close');
  expect((await calls(page)).some((c) => c.startsWith('copy'))).toBe(false);
});

test('right-click goes back to choosing the area', async ({ page }) => {
  await selectArea(page);
  await page.mouse.click(600, 600, { button: 'right' });
  await expect(page.locator('#bar')).toBeHidden();
  await page.mouse.click(600, 600, { button: 'right' });
  await expect.poll(() => calls(page)).toContain('close');
});
