#!/usr/bin/env bash
# Prints tested=true when a pull_request run of ci.yml already passed on the exact tree of HEAD, else tested=false.
# A PR's run tests GitHub's merge of the PR into its base; when the base did not move before the merge, the commit
# that lands has that same tree, so testing it again proves nothing new. The PR run marks a passing tree with an
# artifact named ci-ok-tree-<tree> (ci.yml, ci-ok job). Any doubt (no marker, an API error) answers false: run it all.
set -uo pipefail

tree=$(git rev-parse 'HEAD^{tree}') || { echo tested=false; exit 0; }
count=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=ci-ok-tree-$tree" \
  --jq '[.artifacts[] | select(.expired | not)] | length' 2>/dev/null) || count=0
if [ "${count:-0}" -gt 0 ] 2>/dev/null; then echo tested=true; else echo tested=false; fi
