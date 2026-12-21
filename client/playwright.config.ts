import { defineConfig, devices } from '@playwright/test';

// The e2e specs (every e2e/*.spec.ts) on WebKit: Safari's engine, which the Playwright MCP passes (Chromium) never exercise.
// The specs mock every /api call, so only the Vite dev server is needed; a server already on the port is reused.
const PORT = Number(process.env.VITE_DEV_PORT ?? 5173);

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  // Every test mocks its own API routes and shares no state, so tests (not only files) spread over the workers. CI's
  // runner has 4 cores (Playwright's default would take 2); locally the default, half the cores, stays.
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  // WebKit is the point; Chromium validates the spec itself on a host where WebKit cannot launch (WSL without its
  // system libraries) and in the app-breaker's env group.
  // Both at 360×640, the low-end Android target the budgets are measured at (CLAUDE.md §2b).
  projects: [
    {
      name: 'webkit',
      use: {
        ...devices['iPhone SE'],
        browserName: 'webkit',
        viewport: { width: 360, height: 640 },
      },
    },
    {
      name: 'chromium',
      use: {
        ...devices['Pixel 5'],
        browserName: 'chromium',
        viewport: { width: 360, height: 640 },
      },
    },
  ],
  webServer: {
    command: 'pnpm run dev',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
