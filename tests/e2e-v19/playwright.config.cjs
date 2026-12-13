// Real-browser tests for the v19 trial. Run: npx playwright test -c tests/e2e-v19/playwright.config.cjs
// Set PW_CHROMIUM_PATH to use a preinstalled Chromium instead of a downloaded one.
const path = require('node:path');
const os = require('node:os');
const { defineConfig, devices } = require('@playwright/test');

const port = Number(process.env.E2E_PORT || 4719);
process.env.E2E_PORT = String(port);
const hhPort = Number(process.env.E2E_HH_PORT || 4720);
process.env.E2E_HH_PORT = String(hhPort);
const fs = require('node:fs');
const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atokore-e2e-'));
process.env.E2E_SITE_ROOT ||= path.join(runRoot, 'site');
process.env.E2E_SCREEN_DIR ||= path.join(runRoot, 'screens');
process.env.PYTHONDONTWRITEBYTECODE = '1';
const chromiumLaunch = process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {};
// E2E_TZ runs the browsers in another time zone (e.g. Asia/Tokyo; Work tests in Japan, CI runs in UTC).
const iphone = { isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ja-JP', ...(process.env.E2E_TZ ? { timezoneId: process.env.E2E_TZ } : {}) };

module.exports = defineConfig({
  testDir: __dirname,
  outputDir: process.env.E2E_OUTPUT_DIR || path.join(runRoot, 'test-results'),
  testMatch: /.*\.spec\.cjs/,
  timeout: 60000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 390, height: 844 }, ...iphone },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...iphone, viewport: { width: 390, height: 844 }, launchOptions: chromiumLaunch } },
    ...(process.env.E2E_SKIP_WEBKIT ? [] : [{ name: 'webkit', use: { ...devices['iPhone 13'], locale: 'ja-JP', ...(process.env.E2E_TZ ? { timezoneId: process.env.E2E_TZ } : {}) } }]),
  ],
  webServer: [{
    command: `node ${JSON.stringify(path.join(__dirname, 'server.cjs'))}`,
    url: `http://127.0.0.1:${port}/ig-public-assets/preview-baby-v19/`,
    reuseExistingServer: false,
    timeout: 60000,
    env: { E2E_SITE_ROOT: process.env.E2E_SITE_ROOT, E2E_PORT: String(port) },
  }, {
    // Household sharing tests: Supabase Auth/RPC stand-in running the real migration SQL in PGlite.
    command: `node ${JSON.stringify(path.join(__dirname, '../household/emulator.cjs'))}`,
    url: `http://127.0.0.1:${hhPort}/__test/health`,
    reuseExistingServer: false,
    timeout: 60000,
    env: { E2E_HH_PORT: String(hhPort) },
  }],
});
