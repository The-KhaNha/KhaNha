#!/usr/bin/env bash
# Whether a staging deploy would change anything (deploy-staging.yml, its first job, before the staging approval):
# prints needed=true or needed=false for $GITHUB_OUTPUT.
# Usage: scripts/ci/deploy-needed.sh <deployed-commit> <commit>
#   deployed-commit: the commit staging runs (its /api/health), empty when unknown.
# Needed when a path that goes into an image, the host or the deploy itself changed between the two. Anything this
# cannot tell (no deployed commit, one git does not have) counts as needed: a doubt deploys, it never skips.
set -euo pipefail

deployed=${1:-}
commit=${2:?usage: deploy-needed.sh <deployed-commit> <commit>}

# The images are built from client/ and server/ (migrations included); tests and Markdown never reach them.
paths=(
  client server infra/host .github/workflows/deploy-staging.yml
  scripts/ci/deploy-host.sh scripts/ci/deploy-migrate.sh scripts/ci/deploy-smoke.sh scripts/ci/image-smoke.sh
  ':(exclude,glob)**/*.test.*' ':(exclude,glob)**/*.md' ':(exclude)server/test' ':(exclude)client/e2e'
  ':(exclude)client/e2e-staging'
)

if [[ ! $deployed =~ ^[0-9a-f]{40}$ ]] || ! git cat-file -e "$deployed^{commit}" 2>/dev/null; then
  echo "deploy-needed: staging's commit is unknown (${deployed:-none}): deploying" >&2
  echo needed=true
elif git diff --quiet "$deployed" "$commit" -- "${paths[@]}"; then
  echo "deploy-needed: nothing that reaches staging changed since ${deployed:0:7}" >&2
  echo needed=false
else
  echo needed=true
fi
