import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// The same e2e specs against the built app, as production serves it: `vite build` then `vite preview`, so hashed chunks
// and a handful of requests per page instead of the dev server's hundreds of source modules. Mode development: it signs
// in to local Supabase like the dev server (the specs mock the API either way). The build goes inside node_modules,
// which every tool already ignores.
const PORT = Number(process.env.E2E_PREVIEW_PORT ?? 4173);
const OUT = 'node_modules/.e2e-preview';

export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: `http://localhost:${PORT}` },
  webServer: {
    command:
      `pnpm exec vite build --mode development --outDir ${OUT} --emptyOutDir --logLevel warn && ` +
      `pnpm exec vite preview --mode development --outDir ${OUT} --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
