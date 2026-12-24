#!/usr/bin/env bash
# Run the Worker locally on made-up cards (PREVIEW=1, a local database, no secrets) and take the screenshots.
# Usage: scripts/shots.sh <checkout of the code to shoot> <output folder> <port>
set -euo pipefail
src="$1"; out="$2"; port="${3:-8787}"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$(dirname "$out")"
cd "$src"
npm ci --no-audit --no-fund >/dev/null
export WRANGLER_SEND_METRICS=false
npx wrangler d1 migrations apply sente --local >/dev/null
npx wrangler dev --local --port "$port" --var PREVIEW:1 --var URGENT_LABELS:urgent >"${TMPDIR:-/tmp}/sente-wrangler-$port.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
log="${TMPDIR:-/tmp}/sente-wrangler-$port.log"
ready=""
for _ in $(seq 1 90); do
  if curl -sf -o /dev/null "http://localhost:$port/"; then ready=1; break; fi
  sleep 1
done
[ -n "$ready" ] || { echo "the local Worker did not start:" >&2; cat "$log" >&2; exit 1; }
node "$here/shots.mjs" "http://localhost:$port/" "$out"
