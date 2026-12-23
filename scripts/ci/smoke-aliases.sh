#!/usr/bin/env bash
# Tags the images built as khanha-api:ci and khanha-web:ci under the names a release's own image-smoke.sh runs, so
# deploy-production.yml can smoke (and roll back to) a release older than the rename, whose script runs the names of
# its day (#329 review). $1: that release's scripts/ci/image-smoke.sh. A release that already uses the new names, or
# names no image, needs nothing.
set -euo pipefail

smoke=$1
for kind in api web; do
  name=$(grep -o -m1 -E "[a-z]+-${kind}:ci" "$smoke" || true)
  if [ -n "$name" ] && [ "$name" != "khanha-${kind}:ci" ]; then
    docker tag "khanha-${kind}:ci" "$name"
    echo "smoke-aliases: khanha-${kind}:ci is also $name"
  fi
done
