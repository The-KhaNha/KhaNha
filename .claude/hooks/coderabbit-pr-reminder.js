#!/usr/bin/env node
// PreToolUse(Bash): when a command opens a PR or marks a draft ready, put the CodeRabbit duties in front of the agent.
// Both spend the account's one review an hour (.claude/rules/workflow.md §21 "CodeRabbit budget"), and that file does
// not load in a session that only touched client/ or server/, so sessions opened PRs without it and left rate-limited
// reviews unrun. Advisory: it never blocks a call, and prints nothing for any other command.
// Self-check: node .claude/hooks/coderabbit-pr-reminder.js --self-test

const OPENS_REVIEW = /\bgh\s+pr\s+(?:create|ready)\b/;

const REMINDER =
  '[coderabbit budget] This spends a CodeRabbit review (about one an hour across every PR this account opens; ' +
  '.claude/rules/workflow.md §21 "CodeRabbit budget"). Open a PR only when it is complete; with several ready, open ' +
  'the rest as drafts and `gh pr ready` one per freed hour. A docs/plans-only no-release PR may carry `[skip review]` ' +
  'in its title. After the PR opens or is marked ready, wait a minute or two and read its comments ONCE, even though ' +
  'you then stop: if ' +
  'CodeRabbit says "Review limit reached", wait the time it gives (schedule a wakeup), then comment ' +
  '`@coderabbitai review` exactly once. Never push, close or reopen to trigger a review.';

/** The hook's output for a tool call, or '' when the call does not open a review. */
function remind(input) {
  const command = input?.tool_input?.command;
  if (typeof command !== 'string' || !OPENS_REVIEW.test(command)) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: REMINDER } });
}

if (process.argv.includes('--self-test')) {
  const assert = require('node:assert');
  const call = (command) => ({ tool_name: 'Bash', tool_input: { command } });
  for (const command of [
    'gh pr create --base dev --title "x" --body-file /tmp/b.md',
    'git push -u origin feat/x && gh pr create --draft --fill',
    'gh pr ready 291',
  ]) {
    const out = JSON.parse(remind(call(command)));
    assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse', command);
    assert.match(out.hookSpecificOutput.additionalContext, /Review limit reached/, command);
    assert.match(out.hookSpecificOutput.additionalContext, /opens or is marked ready/, command);
  }
  for (const quiet of [call('gh pr view 291 --comments'), call('gh pr merge 291 --merge'), call('ls'), {}, null]) {
    assert.equal(remind(quiet), '', `silent for ${JSON.stringify(quiet)}`);
  }
  console.log('coderabbit-pr-reminder: ok');
  process.exit(0);
}

let input;
try {
  input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
process.stdout.write(remind(input));
