import { defineConfig, devices } from '@playwright/test';

const PORT = 5199;

const browser = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1400, height: 900 },
  // Use the real GPU on Windows so scrolling timings resemble a normal browser; headless defaults to
  // software rendering, which is several times slower for large canvases.
  launchOptions:
    process.platform === 'win32'
      ? { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }
      : {},
};

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 60_000,
  // The dev server compiles pdf.js on first use, which can take several seconds on a cold start.
  expect: { timeout: 15_000 },
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    acceptDownloads: true,
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
    // The loading pulse is cosmetic. With several headless browsers sharing one GPU, running it in every
    // worker starves them all, so tests run with reduced motion (the app honours that setting).
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'chromium', testIgnore: /large-pdf/, use: browser },
    // Timing checks run on their own, after the other tests, so parallel browsers do not skew them.
    {
      name: 'large-pdf',
      testMatch: /large-pdf/,
      dependencies: ['chromium'],
      fullyParallel: false,
      use: browser,
    },
  ],
  webServer: {
    // --bypass-lock lets the tests run while `npm start` is open in another terminal.
    command: `npx vite --port ${PORT} --strictPort --bypass-lock`,
    env: { VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
