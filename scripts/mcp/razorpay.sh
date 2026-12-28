#!/bin/bash
# Razorpay's own MCP server (razorpay/razorpay-mcp-server), local and in test mode, for Claude Code (.mcp.json).
# The keys come from server/.env, the same ones the adapter's live tests use (PAYMENTS.md "Razorpay"), or, when it has
# none, from server/.env.staging (staging's test keys). Both keys come from the one file, never a mix. They reach the
# container by name (-e NAME), never on a command line, and are never printed. Anything but an rzp_test_ key is
# refused: Razorpay's hosted MCP is live mode only, and an agent is never handed live money.
# The image is pinned to a published commit tag; bump it on purpose, as with any dependency.
set -euo pipefail
image=razorpay/mcp:18023815a983a6027d09207889ccafb943f03e5f
server=$(cd "$(dirname "$0")/../.." && pwd)/server
value() { sed -n "s/^$2=//p" "$1" 2>/dev/null | tail -n 1; }
for env_file in "$server/.env" "$server/.env.staging"; do
  RAZORPAY_KEY_ID=$(value "$env_file" RAZORPAY_KEY_ID)
  RAZORPAY_KEY_SECRET=$(value "$env_file" RAZORPAY_KEY_SECRET)
  if [ -n "$RAZORPAY_KEY_ID" ] && [ -n "$RAZORPAY_KEY_SECRET" ]; then break; fi
done
if [ -z "$RAZORPAY_KEY_ID" ] || [ -z "$RAZORPAY_KEY_SECRET" ]; then
  echo "razorpay-mcp: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET (test mode) in server/.env or server/.env.staging" >&2
  exit 1
fi
case $RAZORPAY_KEY_ID in
  rzp_test_*) ;;
  *) echo "razorpay-mcp: only an rzp_test_ key is accepted; this MCP never runs against live money" >&2; exit 1 ;;
esac
export RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET
exec docker run --rm -i -e RAZORPAY_KEY_ID -e RAZORPAY_KEY_SECRET "$image"
