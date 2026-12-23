// The product is KhaNha: the old name must not come back in what people read or what the code is called (it did twice,
// in text merged from dev after the rename). History keeps it: migrations pushed before the rename are append-only, and
// the changelogs record what shipped under it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** The first migration after the rename; every earlier one is history. */
const RENAME_MIGRATION = 'server/supabase/migrations/20261222120000_rename_signup_message.sql';

const history = (path) =>
  (path.startsWith('server/supabase/migrations/') && path < RENAME_MIGRATION) ||
  /(^|\/)CHANGELOG\.md$/.test(path) ||
  path.startsWith('.changes/') ||
  path === 'scripts/ci/old-name.test.mjs' ||
  // The one place that names the old storage prefix: it moves a browser's old keys to the new ones (#329 review).
  path === 'client/src/lib/legacyStorage.ts' ||
  path === 'client/src/lib/legacyStorage.test.ts' ||
  // A release older than the rename runs these image names in its own smoke script (scripts/ci/smoke-aliases.sh).
  path === 'scripts/ci/smoke-aliases.test.mjs';
/** The test lock keeps its old file name so a checkout of an older branch shares it (server/test/setup/run-lock.ts). */
const KEPT = 'food-pickup-server-tests.lock';

test('the old name appears nowhere but history', () => {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-n', '-I', '-i', '-E', 'food[ _-]?pickup'], {
      cwd: root,
      encoding: 'utf8',
    });
  } catch (err) {
    // git grep exits 1 when nothing matches.
    if (err.status !== 1) throw err;
  }
  const hits = out
    .split('\n')
    .filter(Boolean)
    .filter((line) => !history(line.slice(0, line.indexOf(':'))))
    .filter((line) => /food[ _-]?pickup/i.test(line.replaceAll(KEPT, '')));
  assert.deepEqual(hits, []);
});

// The old prefix too: storage keys (fp_cart), image names (fp-api) and the compose variable (FP_ENV) are khanha now.
// Work merged from dev after the rename brought new fp_ keys back (fp_banner_dismissed, fp_oauth_next), and a bare
// fp_ in a pattern (storageKeys.test.ts scanning for fp_ keys) made that test pass while checking nothing.
test('the old fp prefix appears nowhere but history', () => {
  let out = '';
  try {
    out = execFileSync(
      'git',
      ['grep', '-n', '-I', '-E', String.raw`\bfp_|\bfp-(api|web)\b|\bFP_ENV\b`],
      { cwd: root, encoding: 'utf8' },
    );
  } catch (err) {
    if (err.status !== 1) throw err;
  }
  const hits = out
    .split('\n')
    .filter(Boolean)
    .filter((line) => !history(line.slice(0, line.indexOf(':'))));
  assert.deepEqual(hits, []);
});
