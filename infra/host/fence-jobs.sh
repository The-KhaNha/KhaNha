#!/bin/bash
# Pauses the database jobs that wait for their processes (docs/JOBS.md "Jobs that wait for their processes"):
# deletes the process_heartbeats rows, so a gated job runs again only once a process started since beats.
# apply-release.sh runs it around every start. A release older than the heartbeats never beats, so after a rollback to
# one its gated jobs stay paused, instead of trusting the newer processes' last beat for up to two minutes.
# Reads SUPABASE_URL and SUPABASE_SECRET_KEY from render-env.sh's files and never prints the key, nor puts it on a
# command line (other processes can read arguments).
# Usage: fence-jobs.sh
set -euo pipefail
dir=${ENV_DIR:-/run/khanha}
value() { sed -n "s/^$1=//p" "$dir/params.env" "$dir/secret.env" 2>/dev/null | tail -n 1; }
url=$(value SUPABASE_URL)
key=$(value SUPABASE_SECRET_KEY)
if [ -z "$url" ] || [ -z "$key" ]; then
  echo "fence-jobs: SUPABASE_URL or SUPABASE_SECRET_KEY is not in $dir" >&2
  exit 1
fi
headers=$(mktemp)
trap 'rm -f "$headers"' EXIT
printf 'apikey: %s\nAuthorization: Bearer %s\n' "$key" "$key" >"$headers"
# PostgREST refuses a DELETE without a filter; process <> '' is every row.
curl -fsS --max-time 10 -o /dev/null -X DELETE -H @"$headers" "$url/rest/v1/process_heartbeats?process=neq."
echo "fence-jobs: heartbeats cleared; gated jobs wait for the processes now starting"
