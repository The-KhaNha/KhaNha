import { defineConfig, devices } from '@playwright/test';

// The browser smoke after each staging deploy (deploy-staging.yml; P8, "Later: staging on AWS", item 3): one real
// order on a phone viewport, against the deployed app and its real API, as the seeded customer. Never production,
// which gets no test orders. STAGING_URL is the customer host; SMOKE_EMAIL and SMOKE_PASSWORD are the customer's.
export default defineConfig({
  testDir: './e2e-staging',
  timeout: 90_000,
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.STAGING_URL ?? 'https://staging.khanha.in',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Pixel 5'],
        browserName: 'chromium',
        viewport: { width: 360, height: 640 },
      },
    },
  ],
});
