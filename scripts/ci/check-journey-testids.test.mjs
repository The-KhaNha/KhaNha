import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { missingTestIds } from './check-journey-testids.mjs';

test('the repository has every id its journeys use', () => {
  const { used, missing } = missingTestIds(fileURLToPath(new URL('../..', import.meta.url)));
  assert.ok(used.length > 0);
  assert.deepEqual(missing, []);
});

test('reports an id that only a test file or a comment still names', () => {
  const root = mkdtempSync(join(tmpdir(), 'journey-ids-'));
  try {
    mkdirSync(join(root, 'client/e2e-journeys'), { recursive: true });
    mkdirSync(join(root, 'client/src'), { recursive: true });
    writeFileSync(
      join(root, 'client/e2e-journeys/a.spec.ts'),
      `getByTestId('journey-pay'); locator('[data-testid="journey-gone"]');`,
    );
    writeFileSync(
      join(root, 'client/src/A.tsx'),
      '<b data-testid="journey-pay" /> // journey-gone',
    );
    writeFileSync(join(root, 'client/src/A.test.tsx'), "'journey-gone'");
    assert.deepEqual(missingTestIds(root).missing, ['journey-gone']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
