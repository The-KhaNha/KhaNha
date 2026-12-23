// infra/host/apply-release.sh with fake aws, docker and curl on the PATH (P8 PR 04): what it starts, in what order,
// and how it exits. The release parameter is FAKE_RELEASE; a tag pair listed in NEVER_READY never answers /api/ready.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../infra/host/apply-release.sh', import.meta.url));

const fakes = {
  aws: `#!/bin/sh
case "$1 $2" in
  "ssm get-parameter")
    [ -z "$FAKE_AWS_ERROR" ] || { echo "An error occurred ($FAKE_AWS_ERROR) when calling the GetParameter operation" >&2; exit 254; }
    [ -n "$FAKE_RELEASE" ] || { echo "An error occurred (ParameterNotFound) when calling the GetParameter operation" >&2; exit 254; }
    echo "$FAKE_RELEASE" ;;
  "ecr get-login-password") echo password ;;
  *) echo "unexpected aws $*" >&2; exit 2 ;;
esac`,
  docker: `#!/bin/sh
# Reads the password like the real one: exiting unread would SIGPIPE the piped aws, which pipefail turns into a failure.
[ "$1" = login ] && { cat > /dev/null; exit 0; }
# The reconciler's container and its health: unhealthy while the running tags are listed in RECONCILER_SICK.
[ "$1" = ps ] && { echo c0ffee; exit 0; }
# Whether a server image carries dist/src/reconciler.js: not for a server tag listed in NO_RECONCILER.
if [ "$1" = run ]; then
  case ",$NO_RECONCILER," in *",\${5##*:},"*) exit 1 ;; *) exit 0 ;; esac
fi
if [ "$1" = inspect ]; then
  case ",$RECONCILER_SICK," in *",$(cat "$STATE/current"),"*) echo unhealthy ;; *) echo healthy ;; esac
  exit 0
fi
echo "$WEB_TAG $SERVER_TAG" >> "$STATE/ups"
echo "up $WEB_TAG $SERVER_TAG" >> "$STATE/log"
echo "$WEB_TAG $SERVER_TAG" > "$STATE/current"
# Like compose: the containers are already replaced when the health wait fails.
case ",$UP_FAILS," in *",$WEB_TAG $SERVER_TAG,"*) exit 1 ;; esac`,
  // fence-jobs.sh: FENCE_FAILS makes it fail, as an unreachable database would.
  fence: `#!/bin/sh
echo fence >> "$STATE/log"
[ -z "$FENCE_FAILS" ]`,
  curl: `#!/bin/sh
case ",$NEVER_READY," in *",$(cat "$STATE/current"),"*) exit 22 ;; esac`,
};

function run(
  args,
  {
    release = '',
    neverReady = '',
    upFails = '',
    awsError = '',
    fenceFails = '',
    reconcilerSick = '',
    noReconciler = '',
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'apply-release-'));
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  const result = spawnSync('bash', [script, 'production', 'registry.example/khanha', ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      STATE: dir,
      FAKE_RELEASE: release,
      NEVER_READY: neverReady,
      UP_FAILS: upFails,
      FAKE_AWS_ERROR: awsError,
      RENDER_ENV: 'true',
      FENCE_JOBS: join(dir, 'fence'),
      FENCE_FAILS: fenceFails,
      RECONCILER_SICK: reconcilerSick,
      NO_RECONCILER: noReconciler,
      READY_TRIES: '2',
      READY_PAUSE: '0',
    },
  });
  const ups = existsSync(join(dir, 'ups'))
    ? readFileSync(join(dir, 'ups'), 'utf8').trim().split('\n')
    : [];
  const log = existsSync(join(dir, 'log'))
    ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n')
    : [];
  return { status: result.status, ups, log, output: result.stdout + result.stderr };
}

test('applies the candidate tags', () => {
  const { status, ups } = run(['w1', 's1'], { release: 'w0 s0' });
  assert.equal(status, 0);
  assert.deepEqual(ups, ['w1 s1']);
});

test("with no candidate, applies the release parameter's tags", () => {
  const { status, ups } = run([], { release: 'w0 s0' });
  assert.equal(status, 0);
  assert.deepEqual(ups, ['w0 s0']);
});

test('with no candidate and no release yet (the first host), exits cleanly having started nothing', () => {
  const { status, ups, output } = run([]);
  assert.equal(status, 0);
  assert.deepEqual(ups, []);
  assert.match(output, /nothing to apply/);
});

test("a candidate that never becomes ready ends on the parameter's tags, with a non-zero exit", () => {
  const { status, ups } = run(['w2', 's2'], { release: 'w0 s0', neverReady: 'w2 s2' });
  assert.notEqual(status, 0);
  assert.deepEqual(ups, ['w2 s2', 'w0 s0']);
});

test('a release lookup that fails for any reason but a missing parameter stops before touching containers', () => {
  const { status, ups } = run([], { release: 'w0 s0', awsError: 'ThrottlingException' });
  assert.notEqual(status, 0);
  assert.deepEqual(ups, []);
});

test("a candidate whose start fails ends on the parameter's tags, with a non-zero exit", () => {
  const { status, ups } = run(['w2', 's2'], { release: 'w0 s0', upFails: 'w2 s2' });
  assert.notEqual(status, 0);
  assert.deepEqual(ups, ['w2 s2', 'w0 s0']);
});

// Gated database jobs wait for the processes being started (fence-jobs.sh): the heartbeats are cleared before each start
// and again after it, since the replaced containers can still beat while compose pulls.
test('clears the heartbeats before and after each start, the way back included', () => {
  assert.deepEqual(run(['w1', 's1'], { release: 'w0 s0' }).log, ['fence', 'up w1 s1', 'fence']);
  assert.deepEqual(run(['w2', 's2'], { release: 'w0 s0', neverReady: 'w2 s2' }).log, [
    'fence',
    'up w2 s2',
    'fence',
    'fence',
    'up w0 s0',
    'fence',
  ]);
});

// The API can be ready while the reconciler never starts or never beats: the release must not be certified then, or CI
// records its tags and a replaced host comes up on a release with no reconciliation (review of #333).
test("a candidate whose reconciler is not healthy ends on the parameter's tags, with a non-zero exit", () => {
  const { status, ups } = run(['w2', 's2'], { release: 'w0 s0', reconcilerSick: 'w2 s2' });
  assert.notEqual(status, 0);
  assert.deepEqual(ups, ['w2 s2', 'w0 s0']);
});

test('the way back needs only the API: a release from before the hosted reconciler has none', () => {
  const { status, ups, output } = run(['w2', 's2'], {
    release: 'w0 s0',
    reconcilerSick: 'w2 s2,w0 s0',
  });
  assert.notEqual(status, 0);
  assert.deepEqual(ups, ['w2 s2', 'w0 s0']);
  assert.match(output, /back on w0 s0/);
});

// An undo with no tags restores the recorded release: the API decides, or the undo reports failure with the API back.
test('the recorded release (an undo with no tags) is held to the API alone', () => {
  const { status, ups } = run([], { release: 'w0 s0', reconcilerSick: 'w0 s0' });
  assert.equal(status, 0);
  assert.deepEqual(ups, ['w0 s0']);
});

// A rollback to a tag from before the hosted reconciler: its image has no reconciler to start.
test('a candidate whose server image has no reconciler is held to the API alone', () => {
  const { status, ups } = run(['w1', 's1'], {
    release: 'w2 s2',
    reconcilerSick: 'w1 s1',
    noReconciler: 's1',
  });
  assert.equal(status, 0);
  assert.deepEqual(ups, ['w1 s1']);
});

test('a fence that fails warns and the release goes on', () => {
  const { status, ups, output } = run(['w1', 's1'], { release: 'w0 s0', fenceFails: '1' });
  assert.equal(status, 0);
  assert.deepEqual(ups, ['w1 s1']);
  assert.match(output, /could not clear the heartbeats/);
});
