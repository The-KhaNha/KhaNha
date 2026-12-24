#!/usr/bin/env bash
# Reloads an environment's host on its recorded release, then smokes it: the reload job of deploy-staging.yml and
# deploy-production.yml, which infra.yml starts after every successful apply so a changed parameter, or a file in
# infra/host carried by the deploy document, reaches the containers. It runs in the deploy workflow's own lock, so it
# never interleaves with a deploy's host, smoke and record steps, and records nothing itself.
# Usage: scripts/ci/deploy-reload.sh <public-url> <supabase-url>
#   RELEASE_PARAMETER: the environment's /khanha/<environment>/release; DEPLOY_ENV and DEPLOY_DOCUMENT as for
#   deploy-host.sh. DEPLOY_HOST_COMMAND and DEPLOY_SMOKE_COMMAND replace the two scripts (tests).
set -euo pipefail
public_url=${1:?usage: deploy-reload.sh <public-url> <supabase-url>}
supabase_url=${2:?usage: deploy-reload.sh <public-url> <supabase-url>}
here=$(dirname "$0")
deploy_host=${DEPLOY_HOST_COMMAND:-$here/deploy-host.sh}
deploy_smoke=${DEPLOY_SMOKE_COMMAND:-$here/deploy-smoke.sh}

if ! current=$(aws ssm get-parameter --name "$RELEASE_PARAMETER" --query Parameter.Value --output text 2>&1); then
  case $current in *ParameterNotFound*) current= ;; *) echo "$current" >&2; exit 1 ;; esac
fi
if [ -z "$current" ]; then
  # A host with no recorded release has nothing to reload: its first deploy renders the parameters anyway.
  echo "deploy-reload: no recorded release in $RELEASE_PARAMETER; nothing to reload"
  exit 0
fi
# Tags end in -<sha7> (staging dev-<sha7>, production <version>-<sha7>): the server tag names the release's commit.
commit=$(git rev-parse --verify "${current##*-}^{commit}")
echo "deploy-reload: reloading $current ($commit)"
"$deploy_host"
"$deploy_smoke" "$public_url" "$commit" "$supabase_url"
