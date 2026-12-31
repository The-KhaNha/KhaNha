import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Taken at load, before any test can fake timers: a test that leaves fake timers on must not hang the wait below.
const realSetImmediate = globalThis.setImmediate;
const nextImmediate = () => new Promise<void>((resolve) => realSetImmediate(resolve));

afterEach(async () => {
  cleanup();
  // Unmounting an open sheet takes its history entry back (useBackToClose). jsdom delivers that popstate three
  // setImmediate hops later; if it lands in the next test, useBackToClose counts that test's own Back as this pop and
  // its sheet stays open (failed the release CI twice, FeatureSwitches). A setTimeout(0) can fire between the hops.
  for (let hop = 0; hop < 4; hop += 1) await nextImmediate();
});
