const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests',
  testMatch: 'ui.spec.cjs',
  workers: 1,
  timeout: 30000,
  outputDir: 'artifacts/test-results',
  use: { channel: 'msedge', headless: true, viewport: { width: 1120, height: 790 }, baseURL: 'http://127.0.0.1:5173' },
  webServer: { command: 'npm run preview -- --port 5173 --strictPort', url: 'http://127.0.0.1:5173', reuseExistingServer: true },
});
