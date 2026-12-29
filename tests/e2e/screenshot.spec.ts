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

const isRed = ([r, g]: number[]) => r! > 200 && g! < 90;

/** Red pixels in the whole copy. */
const redCount = (page: Page) =>
  page.evaluate(() => {
    const c = (window as unknown as { __copy: { rgba: number[] } }).__copy;
    let n = 0;
    for (let i = 0; i < c.rgba.length; i += 4) if (c.rgba[i]! > 200 && c.rgba[i + 1]! < 90) n++;
    return n;
  });

async function copyNow(page: Page): Promise<void> {
  const before = (await calls(page)).filter((c) => c.startsWith('copy')).length;
  await page.keyboard.press('Control+c');
  await expect
    .poll(async () => (await calls(page)).filter((c) => c.startsWith('copy')).length)
    .toBe(before + 1);
}

test('a drawn rectangle stays selected and can be dragged; undo puts it back', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('r');
  await drag(page, 150, 150, 250, 250);
  // Drag its left side (not the middle handle) 100 view pixels to the right.
  await drag(page, 150, 170, 250, 170);
  await copyNow(page);
  expect(isRed(await copied(page, 100, 200))).toBe(false);
  expect(isRed(await copied(page, 300, 200))).toBe(true);
  await page.keyboard.press('Control+z');
  await copyNow(page);
  expect(isRed(await copied(page, 100, 200))).toBe(true);
});

test('a corner handle resizes the selected rectangle', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('r');
  await drag(page, 150, 150, 250, 250);
  await drag(page, 250, 250, 300, 280);
  await copyNow(page);
  // The right side moved from view x 250 to 300 (copy x 300 to 400).
  expect(isRed(await copied(page, 300, 200))).toBe(false);
  expect(isRed(await copied(page, 400, 200))).toBe(true);
});

test('a colour clicked while a mark is selected recolours it', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('r');
  await drag(page, 150, 150, 250, 250);
  await page.locator('#colors button[data-color="#43a047"]').click();
  await copyNow(page);
  const [r, g] = await copied(page, 100, 200);
  expect(g).toBeGreaterThan(120);
  expect(r).toBeLessThan(120);
});

test('dragging an arrow end moves that end only', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('a');
  await drag(page, 150, 200, 250, 200);
  await drag(page, 250, 200, 250, 280);
  await copyNow(page);
  // The start stays; the old middle is empty; the new line passes view (200, 240).
  expect(isRed(await copied(page, 102, 200))).toBe(true);
  expect(isRed(await copied(page, 200, 200))).toBe(false);
  expect(isRed(await copied(page, 200, 280))).toBe(true);
});

test('double-clicking text edits it, and its corner makes it bigger', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('t');
  await page.mouse.click(150, 150);
  await page.keyboard.type('Hi');
  await page.keyboard.press('Enter');
  await page.keyboard.press('t');
  await page.mouse.dblclick(156, 160);
  await expect(page.locator('#txt')).toBeVisible();
  await expect(page.locator('#txt')).toHaveValue('Hi');
  await page.keyboard.press('End');
  await page.keyboard.type('!!');
  await page.keyboard.press('Enter');
  await expect(page.locator('#txt')).toBeHidden();
  await copyNow(page);
  const small = await redCount(page);
  // The text box's bottom right corner, measured with the editor's font (22 view px at 200%).
  const w = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = '44px Inter, "Segoe UI", "Nirmala UI", sans-serif';
    return ctx.measureText('Hi!!').width / 2;
  });
  await drag(page, 150 + w, 150 + 27.5, 150 + w * 2, 150 + 55);
  await copyNow(page);
  expect(await redCount(page)).toBeGreaterThan(small * 2);
});

test('Esc first lets go of the mark; Delete removes a selected mark', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('r');
  await drag(page, 150, 150, 250, 250);
  await page.keyboard.press('Escape');
  await expect(page.locator('#bar')).toBeVisible();
  expect(await calls(page)).not.toContain('close');
  await page.mouse.click(150, 170);
  await page.keyboard.press('Delete');
  await copyNow(page);
  const [r, g, b] = await copied(page, 100, 200);
  expect(r === g && g === b).toBe(true);
});

test('with a tool picked, the area edge still resizes the area', async ({ page }) => {
  await selectArea(page);
  await page.keyboard.press('r');
  await drag(page, 400, 200, 450, 200);
  await copyNow(page);
  expect(await calls(page)).toContain('copy 700x400');
  expect(await redCount(page)).toBe(0);
});

const boxOf = async (page: Page, id: string) => (await page.locator(id).boundingBox())!;

async function dragBar(page: Page, x: number, y: number): Promise<void> {
  const g = await boxOf(page, '#grip');
  await drag(page, g.x + g.width / 2, g.y + g.height / 2, x, y);
}

test('the toolbar can be dragged away, stays on screen, and double-click puts it back', async ({ page }) => {
  await page.keyboard.press('f');
  const home = await boxOf(page, '#bar');
  await dragBar(page, 200, 100);
  const moved = await boxOf(page, '#bar');
  expect(moved.y).toBeLessThan(120);
  // What was under the toolbar can now be drawn on.
  await page.keyboard.press('r');
  await expect(page.locator('#opts')).toBeVisible();
  await drag(page, home.x + 50, home.y + 5, home.x + 150, home.y + 35);
  expect(await boxOf(page, '#bar')).toEqual(moved);
  await dragBar(page, 1279, 799);
  const corner = await boxOf(page, '#bar');
  expect(corner.x + corner.width).toBeLessThanOrEqual(1280);
  expect(corner.y + corner.height).toBeLessThanOrEqual(800);
  const opts = await boxOf(page, '#opts');
  expect(opts.y + opts.height).toBeLessThanOrEqual(corner.y);
  await page.locator('#grip').dblclick();
  expect(await boxOf(page, '#bar')).toEqual(home);
  await copyNow(page);
  expect(await calls(page)).toContain('copy 2560x1600');
  expect(await redCount(page)).toBeGreaterThan(0);
});

test('the full screen button takes the whole screen, and again returns to the area', async ({ page }) => {
  await selectArea(page);
  await page.locator('#fullB').click();
  await expect(page.locator('#fullB')).toHaveAttribute('aria-pressed', 'true');
  await copyNow(page);
  expect(await calls(page)).toContain('copy 2560x1600');
  await page.locator('#fullB').click();
  await expect(page.locator('#fullB')).toHaveAttribute('aria-pressed', 'false');
  await copyNow(page);
  expect(await calls(page)).toContain('copy 600x400');
});
