#!/usr/bin/env node
// PreToolUse(Bash): denies git commands that throw away work in the shared working tree. Parallel subagents edit
// the same checkout, so one `git stash` or `checkout .` silently wipes another agent's edits.
// Commit, merge and rebase are NOT blocked here: they are policy (CLAUDE.md), so the main agent can run them when
// the user asks. `git branch -D` is allowed for a branch that holds nothing to lose (`safeToDelete`, CLAUDE.md §12).
// Self-check: node .claude/hooks/block-destructive-git.js --self-test

const { execFileSync } = require('node:child_process');

const BRANCH_DELETE = 'git branch -D';
const FORBIDDEN = [
  [/\bgit\s+stash\b/, 'git stash'],
  [/\bgit\s+reset\s+(?:.*\s)?--(?:hard|merge)\b/, 'git reset --hard / --merge'],
  [/\bgit\s+restore\s+(?:.*\s)?(?:\.|--)(?:\s|$)/, 'git restore . / -- <path>'],
  [/\bgit\s+checkout\s+(?:.*\s)?(?:\.|--)(?:\s|$)/, 'git checkout . / -- <path>'],
  [/\bgit\s+clean\s+(?:.*\s)?(?:-[a-zA-Z]*f|--force\b)/, 'git clean -f / --force'],
  [/\bgit\s+push\s+(?:.*\s)?(?:-f|--force(?:-with-lease)?(?:=\S*)?)(?:\s|$)/, 'git push --force'],
  [/\bgit\s+branch\s+(?:.*\s)?(?:-D|--delete\s+--force|--force\s+--delete)(?:\s|$)/, BRANCH_DELETE],
];

// Never deleted by an agent, merged or not.
const PROTECTED = /^(?:main|dev|feat\/P\d+)$/;
// Where a finished branch's work lands: dev for features, main for hotfixes (CLAUDE.md §21).
const BASES = ['origin/dev', 'origin/main'];

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/**
 * Whether deleting a local branch loses nothing: it is not protected, not checked out in any worktree (where it may
 * hold uncommitted work), and merging it into dev or main would change nothing, which is what a squash-merged PR
 * leaves behind (`git branch -d` refuses those, since their commits are not in the base's history). Anything that
 * cannot be checked (no such branch, a stale or missing base, a conflict, a git without `merge-tree --write-tree`)
 * counts as "no". ponytail: a branch merged long ago whose lines dev has since changed again conflicts here and stays;
 * the user deletes those by hand.
 */
function safeToDelete(branch, cwd) {
  if (PROTECTED.test(branch)) return false;
  const ref = `refs/heads/${branch}`;
  try {
    git(cwd, ['rev-parse', '--verify', '--quiet', ref]);
    if (git(cwd, ['worktree', 'list', '--porcelain']).split('\n').includes(`branch ${ref}`)) return false;
  } catch {
    return false;
  }
  return BASES.some((base) => {
    try {
      return git(cwd, ['merge-tree', '--write-tree', base, ref]) === git(cwd, ['rev-parse', `${base}^{tree}`]);
    } catch {
      return false;
    }
  });
}

// The branch names after `-D` in each `git branch` call of the command, up to the next shell separator or redirection
// (`2>&1` once read as a branch named `2>` and blocked a delete it should have allowed).
function deletedBranches(normalized) {
  const names = [];
  for (const [, args] of normalized.matchAll(/\bgit\s+branch\s+([^;&|\n]*)/g)) {
    if (!/(?:^|\s)(?:-D|--force)(?:\s|$)/.test(args)) continue;
    for (const token of args.split(/\s+/)) {
      if (/[<>]/.test(token)) break;
      if (token && !token.startsWith('-')) names.push(token.replace(/^['"]|['"]$/g, ''));
    }
  }
  return names;
}

function blockedBy(command, cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd()) {
  const dir = command.match(/\bgit\s+-C\s+(\S+)/)?.[1]?.replace(/^['"]|['"]$/g, '') ?? cwd;
  // `git -C <dir> <verb>` and `git -c k=v <verb>` still name the same verb.
  const normalized = command.replace(/\bgit\s+(?:-[Cc]\s+\S+\s+)+/g, 'git ');
  const hit = FORBIDDEN.find(([re]) => re.test(normalized));
  if (!hit) return undefined;
  if (hit[1] === BRANCH_DELETE) {
    const names = deletedBranches(normalized);
    if (names.length > 0 && names.every((name) => safeToDelete(name, dir))) return undefined;
  }
  return hit[1];
}

if (process.argv.includes('--self-test')) {
  const assert = require('node:assert');
  const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(require('node:os').tmpdir(), 'block-destructive-git-'));
  const g = (...args) =>
    git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args]);
  try {
    // main is the base; dev = main plus the squash of `squashed`; `ahead` holds a change found nowhere else.
    g('init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'a'), '1\n');
    g('add', 'a');
    g('commit', '-qm', 'base');
    g('update-ref', 'refs/remotes/origin/main', 'HEAD');
    g('branch', 'squashed');
    g('branch', 'ahead');
    g('switch', '-q', 'squashed');
    writeFileSync(join(dir, 'a'), '2\n');
    g('commit', '-qam', 'work');
    g('switch', '-q', 'main');
    writeFileSync(join(dir, 'a'), '2\n');
    g('commit', '-qam', 'squash of work');
    g('update-ref', 'refs/remotes/origin/dev', 'HEAD');
    g('switch', '-q', 'ahead');
    writeFileSync(join(dir, 'b'), 'x\n');
    g('add', 'b');
    g('commit', '-qm', 'unmerged');
    g('switch', '-q', 'main');

    for (const cmd of [
      'git stash',
      'git stash pop',
      'cd x && git reset --hard HEAD~1',
      'git -C /tmp/r reset --merge',
      'git restore .',
      'git restore -- a.ts',
      'git checkout .',
      'git checkout -- src/a.ts',
      'git clean -fd',
      'git clean --force',
      'git push -f origin main',
      'git push --force-with-lease',
      'git branch -D feat', // no such branch
      'git branch -D ahead', // work found nowhere else
      'git branch -D squashed ahead', // one of them unmerged
      'git branch --delete --force ahead',
      'git branch -D ahead 2>&1', // a redirection does not hide unmerged work
      'git branch -D main', // protected
      'git branch -D squashed && git stash', // the other command still counts
    ]) {
      assert.ok(blockedBy(cmd, dir), `should block: ${cmd}`);
    }
    for (const cmd of [
      'git status',
      'git diff HEAD',
      'git checkout -b feat',
      'git checkout main',
      'git restore --staged a.ts',
      'git commit -m x',
      'git merge origin/dev',
      'git rebase main',
      'git push origin feat',
      'git branch -d merged',
      'git reset HEAD a.ts',
      'git log --stat',
      'git branch -D squashed', // squash-merged into dev: nothing to lose
      'git branch -D squashed 2>&1 | tail -1', // a redirection is not a branch name
      'git branch -D squashed > /dev/null',
      `git -C ${dir} branch -D squashed`,
    ]) {
      assert.equal(blockedBy(cmd, dir), undefined, `should allow: ${cmd}`);
    }
    // Checked out, it may hold uncommitted work.
    g('switch', '-q', 'squashed');
    assert.ok(blockedBy('git branch -D squashed', dir), 'should block a checked-out branch');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('block-destructive-git: ok');
  process.exit(0);
}

let input;
try {
  input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const command = input?.tool_input?.command ?? '';
const label = command && blockedBy(command, input?.cwd || undefined);
if (label) {
  const why =
    label === BRANCH_DELETE
      ? `a branch may be deleted only when it is not main, dev or feat/P<n>, is not checked out anywhere, and merging ` +
        `it into origin/dev or origin/main would change nothing (run \`git fetch\` first if it was just merged); ` +
        `otherwise it holds work found nowhere else.`
      : `parallel agents share this working tree, and it would discard their uncommitted edits.`;
  const reason =
    `[block-destructive-git] ${label} is blocked: ${why} Read-only git (status, diff, log, show, blame) is fine. ` +
    `If the user explicitly asked for this, tell them to run it themselves. Blocked: \`${command.slice(0, 200)}\``;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
}
