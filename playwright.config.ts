import { defineConfig } from '@playwright/test';

/**
 * Browser tests for table input. They run twice:
 *   dev  – Vite dev server, React Strict Mode (double-invoked effects)
 *   prod – the production build served by `vite preview`
 * Set CHROME_PATH to use an installed Chrome instead of Playwright's Chromium
 * (otherwise run `npx playwright install chromium` once).
 */
const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {};

export default defineConfig({
  testDir: 'tests/browser',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { viewport: { width: 1440, height: 900 }, launchOptions, permissions: ['clipboard-read', 'clipboard-write'] },
  projects: [
    { name: 'dev', use: { baseURL: 'http://localhost:5199/' } },
    { name: 'prod', use: { baseURL: 'http://localhost:4199/' } },
  ],
  webServer: [
    { command: 'npx vite --port 5199 --strictPort', url: 'http://localhost:5199/', reuseExistingServer: false, timeout: 60_000 },
    { command: 'npx vite build && npx vite preview --port 4199 --strictPort', url: 'http://localhost:4199/', reuseExistingServer: false, timeout: 120_000 },
  ],
});
