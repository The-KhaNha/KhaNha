import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// server-tests runs the suite as N jobs, each `vitest --shard=<shard>/<N>`. A shard list that is not exactly 1..N
// leaves a slice of the files run by nobody (or twice), and CI stays green over tests that never ran.
export function shardProblems(ci) {
  const job = ci.split(/\n {2}server-tests:\n/)[1]?.split(/\n {2}\S/)[0];
  if (!job) return ['ci.yml has no server-tests job'];
  const list = job.match(/\n {8}shard: \[([^\]]*)\]/);
  if (!list) return ['server-tests has no `shard: [...]` matrix'];
  const shards = list[1].split(',').map((s) => Number(s.trim()));
  const problems = [];
  if (!shards.every((n, i) => n === i + 1))
    problems.push(`shards must be 1..N, got [${shards.join(', ')}]`);
  if (!job.includes('--shard=${{ matrix.shard }}/${{ strategy.job-total }}'))
    problems.push('the test step must run --shard=${{ matrix.shard }}/${{ strategy.job-total }}');
  return problems;
}

test('server-tests shards are 1..N and each runs its own slice of N', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.deepEqual(shardProblems(ci), []);
});

test('a gap in the shard list, or a hard-coded total, is caught', () => {
  const good = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(
    shardProblems(good.replace('shard: [1, 2, 3, 4]', 'shard: [1, 2, 4]')).join(),
    /1\.\.N/,
  );
  assert.match(
    shardProblems(
      good.replace('${{ matrix.shard }}/${{ strategy.job-total }}\n', '${{ matrix.shard }}/3\n'),
    ).join(),
    /must run --shard/,
  );
});
