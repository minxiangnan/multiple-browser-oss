import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e/specs',
  timeout: 60_000,
  workers: 1,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  reporter: [['list'], ['html', { outputFolder: 'tests/artifacts/playwright-report', open: 'never' }]]
});
