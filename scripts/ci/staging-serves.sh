#!/usr/bin/env bash
# Whether staging serves a dev commit (release.yml waits for it, staging-journeys.yml checks it under the deploy
# lock). Yes when its /api/health names that commit or a later one containing it, or an earlier one with nothing
# since that reaches staging (deploy-needed.sh: such a push is never deployed). Prints the commit staging serves.
# Usage: scripts/ci/staging-serves.sh <staging-url> <commit>   (in a checkout of dev with full history)
set -euo pipefail

url=${1:?usage: staging-serves.sh <staging-url> <commit>}
commit=${2:?usage: staging-serves.sh <staging-url> <commit>}

served=$(curl -fsS --max-time 10 "${url%/}/api/health" | jq -r '.commit // empty' || true)
[[ $served =~ ^[0-9a-f]{40}$ ]] || { echo "staging-serves: $url/api/health names no commit" >&2; exit 1; }
echo "$served"
# Deployed after this checkout was made.
git cat-file -e "$served^{commit}" 2>/dev/null || git fetch --quiet origin dev || true
git merge-base --is-ancestor "$commit" "$served" 2>/dev/null ||
  "$(dirname "$0")/deploy-needed.sh" "$served" "$commit" | grep -qx needed=false
