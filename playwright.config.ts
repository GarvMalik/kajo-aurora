import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the Vite dev server with all /api/* calls served from
 * recorded fixtures and the browser clock frozen at the recording time, so results are
 * deterministic. Uses the locally installed Google Chrome (no browser download needed);
 * set PW_CHANNEL=chromium after `npx playwright install chromium` to use the bundled one.
 */
const channel = process.env.PW_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1280, height: 860 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: {
    command: 'npx vite --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 90_000,
  },
});
