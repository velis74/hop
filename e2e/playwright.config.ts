import { defineConfig, devices } from '@playwright/test';

// Runs against the development servers started by scripts/dev.sh and MOTIS (e2e/README.md).
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  outputDir: '../test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: '../playwright-report', open: 'never' }]],
  use: {
    baseURL: process.env.HOP_BASE_URL ?? 'http://127.0.0.1:5180',
    trace: 'retain-on-failure',
    locale: 'en-GB',
    timezoneId: 'Europe/Ljubljana',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        // Headless Firefox has WebGL only through EGL; without a GPU, Mesa renders it in software.
        launchOptions: {
          env: { ...process.env, MOZ_WEBGL_FORCE_EGL: '1' },
          firefoxUserPrefs: { 'webgl.force-enabled': true },
        },
      },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
