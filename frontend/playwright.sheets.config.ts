/**
 * Visual regression screenshots of the creator and grace-period sheets (#848).
 *
 * Eight sheets at their confirm step × light and dark × 1440 px and 360 px.
 * The sheets are mounted by a harness (tests/sheets/) with a stand-in contract
 * client, built on its own into dist-sheets/ by `npm run build:sheets` and
 * served here with the app's production headers (scripts/serve-dist.mjs).
 * See tests/sheet-screenshots.spec.ts.
 *
 * Baselines are made in the Playwright Docker image this file's version pins,
 * locally and in CI, because a different browser build or font set moves
 * pixels. Use the script rather than running this config on your machine:
 *
 *   ./scripts/update-snapshots.sh sheets --check   # compare, as CI does
 *   ./scripts/update-snapshots.sh sheets           # rewrite the baselines
 */

import { defineConfig, devices } from '@playwright/test';

const PORT = 4176;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const theme = (colorScheme: 'light' | 'dark', width: number) => ({
  ...devices['Desktop Chrome'],
  viewport: { width, height: width > 600 ? 900 : 800 },
  colorScheme,
  timezoneId: 'UTC',
  locale: 'en-GB',
});

export default defineConfig({
  testDir: 'tests',
  testMatch: 'sheet-screenshots.spec.ts',
  snapshotDir: 'tests/screenshots',
  snapshotPathTemplate: '{snapshotDir}/{testFilePath}/{arg}-{projectName}{ext}',
  // A missing baseline fails instead of being written, so a sheet added
  // without one cannot pass CI.
  updateSnapshots: 'none',

  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],

  use: {
    baseURL: BASE_URL,
    screenshot: 'only-on-failure',
  },

  expect: {
    // The run is pinned to one browser build and one font set (see above),
    // so no tolerance: any changed pixel fails.
    toHaveScreenshot: { maxDiffPixels: 0 },
  },

  projects: [
    { name: 'sheets-light-1440', use: theme('light', 1440) },
    { name: 'sheets-dark-1440', use: theme('dark', 1440) },
    { name: 'sheets-light-360', use: theme('light', 360) },
    { name: 'sheets-dark-360', use: theme('dark', 360) },
  ],

  // Serves the harness built beforehand: the Playwright image's Node is too old
  // for Vite, so the build runs outside it (scripts/update-snapshots.sh).
  webServer: {
    command: `node scripts/serve-dist.mjs dist-sheets ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
