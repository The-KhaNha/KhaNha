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
  // Whatever the shard count, a list missing shard 2 has a gap.
  assert.match(shardProblems(good.replace(/shard: \[[^\]]*\]/, 'shard: [1, 3]')).join(), /1\.\.N/);
  assert.match(
    shardProblems(
      good.replace('${{ matrix.shard }}/${{ strategy.job-total }}\n', '${{ matrix.shard }}/3\n'),
    ).join(),
    /must run --shard/,
  );
});

// Every `*port` key (port, shadow_port, inspector_port; commented ones are not read). Each shard keeps outgoing
// connections above Supabase's ports (an image pull once held 54322 on a fresh runner):
// a port moved into the reserved-for-outgoing range would bring the clash back.
test("every Supabase port is below the shards' outgoing range", () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const range = ci.match(/ip_local_port_range="(\d+) (\d+)"/);
  assert.ok(range, 'server-tests no longer sets ip_local_port_range');
  const config = readFileSync(
    new URL('../../server/supabase/config.toml', import.meta.url),
    'utf8',
  );
  const ports = [...config.matchAll(/^\s*\w*port = (\d+)/gm)].map((m) => Number(m[1]));
  assert.ok(ports.length > 3, 'no ports found in supabase/config.toml');
  assert.ok(Math.max(...ports) < Number(range[1]), `a Supabase port is at or above ${range[1]}`);
});
