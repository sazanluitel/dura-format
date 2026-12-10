import { defineConfig, devices } from '@playwright/test';

const PORT = 5199;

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
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1400, height: 900 },
        // Use the real GPU on Windows so scrolling timings resemble a normal browser; headless defaults to
        // software rendering, which is several times slower for large canvases.
        launchOptions:
          process.platform === 'win32'
            ? { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }
            : {},
      },
    },
  ],
  webServer: {
    // --bypass-lock lets the tests run while `npm start` is open in another terminal.
    command: `npx vite --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
