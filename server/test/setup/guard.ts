import 'dotenv/config';
import { sep } from 'node:path';
import { afterAll, beforeAll, expect } from 'vitest';
import { startApi, stopApi } from './api';
import { resolveTestTarget } from './target';

// Throws before any test, hook or request runs when the env points anywhere but an allowed target (target.ts).
// Loading the app above connects to nothing; the first database call is in a test or the beforeAll below.
resolveTestTarget();

beforeAll(startApi);
afterAll(stopApi);

// The API suites' fixture customers leave many unpaid checkouts alive: lift the per-customer cap for each of their files
// (helpers.ts, local only). Unit files never load the database client from here.
beforeAll(async () => {
  if (!expect.getState().testPath?.includes(`${sep}test${sep}api${sep}`)) return;
  const { liftPendingCheckoutCap } = await import('./helpers.js');
  await liftPendingCheckoutCap();
});
