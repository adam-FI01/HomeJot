import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run against the built app served by the real server, with a
// fresh data folder each run: npm run build && npm run e2e
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:8095',
    trace: 'off',
    // Lets a machine with a preinstalled Chromium use it instead of downloading one.
    launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] || undefined },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'rm -rf e2e/.data && node server/dist/main.js',
    url: 'http://127.0.0.1:8095/api/health',
    reuseExistingServer: false,
    env: {
      HOMEJOT_PORT: '8095',
      HOMEJOT_HOST: '127.0.0.1',
      HOMEJOT_DATA_DIR: 'e2e/.data',
      HOMEJOT_WEB_DIR: 'web/dist/web/browser',
    },
  },
});
