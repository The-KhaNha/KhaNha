#!/bin/sh
# Writes the container's environment into index.html (its <script type="application/json" id="runtime-env">{}), so one
# image serves every environment and a visit needs no second request for it. Runs from the nginx image's entrypoint
# (after the templates are rendered) and fails the start on a missing or unsafe value. nginx serves the copy written
# here (uid 101 cannot write the html directory), and its .gz for gzip_static.
set -eu

fail() {
  echo "runtime-env: $1" >&2
  exit 1
}

check() {
  name=$1
  value=$2
  required=$3
  if [ -z "$value" ] && [ "$required" = yes ]; then fail "$name must be set"; fi
  case "$value" in
    *\"* | *\\* | *"<"* | *"'"*) fail "$name must not contain quotes, backslashes or <" ;;
  esac
  # A tab or line break inside a JSON string is invalid: the app would drop every setting in the block.
  case "$value" in
    *[[:cntrl:]]*) fail "$name must not contain control characters (tabs, line breaks)" ;;
  esac
}

check API_UPSTREAM "${API_UPSTREAM:-}" yes
check MEDIA_UPSTREAM "${MEDIA_UPSTREAM:-}" yes
check MEDIA_UPLOAD_ORIGIN "${MEDIA_UPLOAD_ORIGIN:-}" no
check PAYMENT_SDK_ORIGINS "${PAYMENT_SDK_ORIGINS:-}" no
check SUPABASE_URL "${SUPABASE_URL:-}" yes
check SUPABASE_PUBLISHABLE_KEY "${SUPABASE_PUBLISHABLE_KEY:-}" yes
check LOG_LEVEL "${LOG_LEVEL:-}" no
check REQUEST_TIMEOUT_MS "${REQUEST_TIMEOUT_MS:-}" no
# The three hosts (lib/hosts.ts), compared with location.host: a lower-case name and an optional port, never a URL.
# Unset, every section shares one origin.
for name in CUSTOMER_HOST STAFF_HOST ADMIN_HOST; do
  eval "value=\${$name:-}"
  # grep matches line by line, so a value with a line break could pass on its first line: refuse any line break first.
  case "$value" in *"
"*) fail "$name must be a host such as staff.example.com (one line)" ;; esac
  if [ -n "$value" ] && ! printf '%s' "$value" | grep -Eqx '[a-z0-9.-]+(:[0-9]+)?'; then
    fail "$name must be a host such as staff.example.com (no scheme, path or capitals)"
  fi
done

html=${RUNTIME_ENV_HTML:-/usr/share/nginx/html/index.html}
mkdir -p /tmp/runtime-env
json=$(printf '{"SUPABASE_URL":"%s","SUPABASE_PUBLISHABLE_KEY":"%s","LOG_LEVEL":"%s","REQUEST_TIMEOUT_MS":"%s","CUSTOMER_HOST":"%s","STAFF_HOST":"%s","ADMIN_HOST":"%s"}' \
  "$SUPABASE_URL" "$SUPABASE_PUBLISHABLE_KEY" "${LOG_LEVEL:-}" "${REQUEST_TIMEOUT_MS:-}" \
  "${CUSTOMER_HOST:-}" "${STAFF_HOST:-}" "${ADMIN_HOST:-}")
# index() and substr(), not sub(): the values are text, never a pattern or a replacement (& would be one there). The
# checks above refuse quotes, backslashes, < and control characters, so the JSON can neither end the data block nor be read as an escape.
awk -v json="$json" '
  !done && /id="runtime-env"/ && index($0, "{}") {
    i = index($0, "{}")
    $0 = substr($0, 1, i - 1) json substr($0, i + 2)
    done = 1
  }
  { print }
  END { if (!done) exit 3 }
' "$html" > /tmp/runtime-env/index.html || fail "$html has no runtime-env block to fill"
gzip -9 -k -f /tmp/runtime-env/index.html
echo "runtime-env: wrote /tmp/runtime-env/index.html"
