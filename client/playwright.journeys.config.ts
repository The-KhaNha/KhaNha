import { defineConfig, devices } from '@playwright/test';

// The release journeys on staging (.github/workflows/staging-journeys.yml; docs/TESTING.md "Staging journeys"): whole
// flows as real people use them, on a phone. Separate from e2e-staging, which runs after every deploy. Never
// production: the workflow refuses any other host.
const phone = {
  ...devices['Pixel 5'],
  browserName: 'chromium' as const,
  viewport: { width: 360, height: 640 },
};

// The workflow uploads test-results, and these journeys sign in to real staging accounts: no trace (it records bearer
// tokens and the sign-in body) and no page snapshot in error-context.md (it prints a filled password field). The
// screenshot stays: the password input is masked and no journey reveals it.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  testDir: './e2e-journeys',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  retries: 1,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.JOURNEY_BASE_URL ?? 'https://staging.khanha.in',
    actionTimeout: 30_000,
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  projects: [
    { name: 'chromium', use: phone },
    // The whole order again, on a desktop and on a slow connection (order.spec.ts reads `metadata.network`).
    {
      name: 'desktop',
      testMatch: 'order.spec.ts',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } },
    },
    { name: 'slow-4g', testMatch: 'order.spec.ts', use: phone, metadata: { network: 'slow-4g' } },
  ],
});
