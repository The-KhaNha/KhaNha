#!/usr/bin/env bash
# Smoke-tests the two images built as khanha-api:ci and khanha-web:ci, on whatever architecture this runner is: ci.yml's
# images job runs it on amd64 and on arm64 (the production host's architecture, P8 PR 03).
# Usage: scripts/ci/image-smoke.sh <git-commit>
set -euo pipefail

commit=${1:?usage: image-smoke.sh <git-commit>}
tmp=${RUNNER_TEMP:-$(mktemp -d)}

# /api/health never touches the database, so dummy Supabase values are enough.
# Each container is tracked only once its `docker run` succeeded, so a rerun never removes one it did not create.
started=()
trap '[ ${#started[@]} -eq 0 ] || docker rm -f ${started[@]+"${started[@]}"} >/dev/null 2>&1 || true' EXIT
docker run -d --name api -p 8000:8000 -e APP_ENV=local -e SUPABASE_URL=http://127.0.0.1:1 \
  -e SUPABASE_SECRET_KEY=sb_secret_ci khanha-api:ci
started+=(api)
docker run -d --name web -p 8080:8080 -e API_UPSTREAM=http://127.0.0.1:1 -e MEDIA_UPSTREAM=http://127.0.0.1:1 \
  -e MEDIA_UPLOAD_ORIGIN=https://media.ci.example \
  -e SUPABASE_URL=https://ci.supabase.co -e SUPABASE_PUBLISHABLE_KEY=sb_publishable_ci khanha-web:ci
started+=(web)

for url in localhost:8000/api/health localhost:8080/healthz localhost:8080/; do
  for _ in $(seq 1 20); do curl -fs -o /dev/null "$url" && break; sleep 1; done
  curl -fsS -o /dev/null -w "$url %{http_code}\n" "$url"
done
# The page carries the container's values (nginx/runtime-env.sh), gzip or not, and boot.js is served.
for enc in identity gzip; do
  curl -fsS --compressed -H "Accept-Encoding: $enc" localhost:8080/ | grep -q '"SUPABASE_URL":"https://ci.supabase.co"' ||
    { echo "/ ($enc) has no runtime-env values"; exit 1; }
done
curl -fsS -o /dev/null localhost:8080/boot.js || { echo "/boot.js is not served"; exit 1; }
curl -fsS localhost:8000/api/health | grep -q "\"commit\":\"$commit\"" ||
  { echo "/api/health does not report commit $commit"; exit 1; }

# The worker's image pipeline: sharp's prebuilt libvips must load and encode in the plain-Alpine runtime.
docker run --rm khanha-api:ci node -e "require('sharp')({create:{width:8,height:8,channels:3,background:'#fff'}}).webp().toBuffer().then(()=>console.log('sharp ok'))" |
  grep -q 'sharp ok' || { echo "sharp does not load in khanha-api"; exit 1; }

# The web manifest goes out as a manifest (nginx's own MIME table says octet-stream).
curl -fsSI localhost:8080/manifest.webmanifest | grep -qi '^content-type: application/manifest+json' ||
  { echo "manifest served with the wrong content type"; exit 1; }

# nginx refuses a body over the API's 100 kB limit itself, in the API's JSON envelope.
head -c 200000 /dev/zero | tr '\0' 'x' > "$tmp/big.json"
code=$(curl -s -o "$tmp/413.json" -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
  --data-binary @"$tmp/big.json" localhost:8080/api/orders)
if [ "$code" != 413 ] || ! grep -q '"PAYLOAD_TOO_LARGE"' "$tmp/413.json"; then
  echo "nginx body limit: got $code"; cat "$tmp/413.json"; exit 1
fi

# The CSP lets the browser post uploads to the bucket, and photos still load only from this origin.
# Enforcing, never Report-Only again (a report nobody reads protects nobody).
csp=$(curl -fsSI localhost:8080/healthz | grep -i '^content-security-policy:')
[ -n "$csp" ] || { echo "no enforcing Content-Security-Policy header"; exit 1; }
echo "$csp" | grep -Eq "connect-src 'self' https://ci.supabase.co https://media.ci.example( [^;]*)?;" ||
  { echo "CSP connect-src lacks the upload origin: $csp"; exit 1; }
echo "$csp" | grep -q "img-src 'self' data: blob:;" || { echo "CSP img-src changed: $csp"; exit 1; }

# Both images send the browser-hardening headers (server/src/middleware/securityHeaders.ts, client/nginx/).
for url in localhost:8000/api/health localhost:8080/healthz; do
  curl -fsSI "$url" | grep -qi '^x-frame-options: DENY' || { echo "$url: no X-Frame-Options"; exit 1; }
  curl -fsSI "$url" | grep -qi '^x-content-type-options: nosniff' || { echo "$url: no nosniff"; exit 1; }
done

# Exact to 0.1 MB: a rounded "50 MB (budget 50 MB)" once hid a 50.4 MB image that failed the check.
check() {
  size=$(docker image inspect --format '{{.Size}}' "$1")
  awk -v n="$1" -v s="$size" -v b="$2" 'BEGIN { printf "%s: %.1f MB (budget %d MB)\n", n, s / 1e6, b }'
  [ "$size" -le $(($2 * 1000000)) ]
}
check khanha-web:ci 50
check khanha-api:ci 300

# The image must be the runner's architecture, or the checks above proved nothing about the host's.
want=$(docker version --format '{{.Server.Arch}}')
for img in khanha-api:ci khanha-web:ci; do
  got=$(docker image inspect --format '{{.Architecture}}' "$img")
  [ "$got" = "$want" ] || { echo "$img is $got, runner is $want"; exit 1; }
done
echo "image smoke passed on $want"
