import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PROOF_TEST_PORT || 3317);
const origin = process.env.PROOF_BASE_URL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  retries: 0,
  workers: 1,
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  use: {
    baseURL: origin,
    headless: true,
  },
  webServer: process.env.PROOF_BASE_URL ? undefined : {
    command: 'npm run start',
    url: `${origin}/api/health`,
    reuseExistingServer: false,
    env: { PORT: String(port), HOSTNAME: '127.0.0.1', PROOF_OWNER_TOKEN: 'proof-browser-test-owner', PROOF_DATA_DIR: '.proof-browser-tests', PROOF_ORIGIN: origin },
  },
});
