// Smoke test of the built Windows desktop app: run `npm run desktop:build` first, then
//   node tests/desktop/smoke.mjs
// It starts the real dura-format.exe with a PDF (as "Open with" does), connects to its WebView2 through
// the remote debugging port, and checks the PDF opened, a second launch hands its PDF to the running
// window, and the page runs under the app's Content-Security-Policy without violations.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// DURA_EXE tests an installed copy instead: %LOCALAPPDATA%\Programs\Dura Format\dura-format.exe.
const exe = process.env.DURA_EXE || join(root, 'src-tauri/target/release/dura-format.exe');
const fixture = (f) => join(root, 'tests/fixtures', f);
const PORT = 9339;

if (process.platform !== 'win32') throw new Error('This smoke test drives the Windows build');
if (!existsSync(exe)) throw new Error(`Build the app first (npm run desktop:build): ${exe} is missing`);

const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` };
const launch = (pdf) => spawn(exe, [pdf], { env, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    } catch {
      // Not listening yet while the app starts; try again shortly.
      await sleep(500);
    }
  }
  throw new Error('The app did not open its debugging port');
}

/** The default value of a registry key, or null when the key is missing. */
function registryDefault(key) {
  try {
    const out = execFileSync('reg', ['query', key, '/ve'], { encoding: 'utf8', windowsHide: true });
    const match = out.match(/REG_(?:EXPAND_)?SZ\s+(.*)/);
    return match ? match[1].trim() : null;
  } catch (err) {
    console.warn(`reg query ${key} failed: ${err.message.split('\n')[0]}`);
    return null;
  }
}

function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`ok - ${what}`);
}

const app = launch(fixture('three-pages.pdf'));
let browser;
try {
  browser = await connect();
  const page = browser.contexts()[0].pages()[0];
  await page.waitForSelector('.pg.ready', { timeout: 20000 });
  check((await page.locator('.pg').count()) === 3, 'a PDF passed on the command line opens (3 pages)');
  check((await page.title()) === 'Dura Format', 'window title is Dura Format');
  check(
    await page.evaluate(() => !navigator.serviceWorker?.controller),
    'no service worker in the desktop app',
  );
  const win = await page.evaluate(() => ({
    w: window.outerWidth,
    h: window.outerHeight,
    aw: screen.availWidth,
    ah: screen.availHeight,
    x: window.screenX - screen.availLeft,
    y: window.screenY - screen.availTop,
  }));
  check(
    win.w <= win.aw * 0.92 && win.h <= win.ah * 0.92 && win.w >= 780 && win.h >= 500,
    `opens as a normal window, not full screen (${win.w}x${win.h} on ${win.aw}x${win.ah})`,
  );
  check(
    Math.abs(win.x + win.w / 2 - win.aw / 2) < 40 && Math.abs(win.y + win.h / 2 - win.ah / 2) < 40,
    `centred on the screen (at ${win.x},${win.y})`,
  );
  const pdfDefault = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('pdf_default_status'));
  check(['default', 'other'].includes(pdfDefault), `reads the default PDF app (${pdfDefault})`);
  if (pdfDefault === 'other') {
    await page.locator('#defaultAsk').waitFor({ state: 'visible', timeout: 5000 });
    check(true, 'offers to become the default PDF app');
  }

  // Watch for policy violations from a fresh start of the page on (the file above was already taken).
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective));
  });
  await page.reload();
  await page.waitForSelector('#bOpenEmpty');

  // A second launch, as when the user double-clicks another PDF, must reuse this window and exit.
  const second = launch(fixture('ten-pages.pdf'));
  const code = await new Promise((r) => second.on('exit', r));
  check(code === 0, 'the second launch exits after handing over its file');
  await page.waitForFunction(() => document.querySelectorAll('.pg').length === 10, null, { timeout: 20000 });
  check(true, 'the second PDF opened in the running window (10 pages)');

  await page.waitForSelector('#docKind:not([hidden]):not(.checking)');
  check((await page.locator('#docKind').textContent()) === 'Text PDF', 'text check runs (Text PDF)');
  // File access is limited to files the user opened: a page that was tricked into it cannot read others.
  const tryRead = (path) =>
    page.evaluate(
      (p) =>
        window.__TAURI_INTERNALS__.invoke('plugin:fs|read_file', { path: p }).then(
          () => 'read',
          (e) => `refused: ${e}`,
        ),
      path,
    );
  check((await tryRead(fixture('ten-pages.pdf'))) === 'read', 'the opened PDF can be read');
  const other = await tryRead(fixture('two-landscape.pdf'));
  check(other.startsWith('refused'), `a PDF that was not opened cannot be read (${other.slice(0, 80)})`);
  const system = await tryRead('C:\\Windows\\win.ini');
  check(system.startsWith('refused'), 'a system file cannot be read');

  const blocked = await page.evaluate(() => window.__csp);
  check(blocked.length === 0, `no Content-Security-Policy violations ${JSON.stringify(blocked)}`);

  if (process.env.DURA_EXE) {
    // Only an installed copy has the registry entries; a build-folder exe has none.
    const icon = registryDefault('HKCU\\Software\\Classes\\DuraFormat.Document\\DefaultIcon');
    const iconFile = icon?.replace(/,\d+$/, '').replace(/^"|"$/g, '');
    check(
      Boolean(iconFile?.toLowerCase().endsWith('pdf-file.ico') && existsSync(iconFile)),
      `PDF files get the document icon, not the app icon (${icon})`,
    );
  }
} finally {
  await browser?.close().catch(() => {});
  app.kill();
}
console.log('desktop smoke test passed');
