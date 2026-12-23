#!/bin/sh
# A throwaway install for the end-to-end tests: the built console, an owner and a demo fleet in a fresh
# temporary directory, on a port of its own so a running dev server is left alone.
set -eu
web=$(cd "$(dirname "$0")/.." && pwd)
server="$web/../server"
dir=$(mktemp -d "${TMPDIR:-/tmp}/routly-e2e-XXXXXX")

export FS_PORT="${E2E_PORT:-5199}"
export FS_DATABASE_DIR="$dir/pg"
export FS_MEDIA_DIR="$dir/media"
export FS_LIVE_DIR="$dir/live"
export FS_CONSOLE_DIR="$web/dist"
export FS_SECURE_COOKIE=false
# Passkeys need the address the browser opens.
export FS_CONSOLE_URL="http://localhost:$FS_PORT"
export FS_INGEST_UNSIGNED=yes
# No lookups leave the machine: addresses and VINs stay blank.
export FS_GEOCODER_URL=
export FS_VIN_DECODER_URL=

(cd "$web" && pnpm build >/dev/null)
cd "$server"
npx tsx src/cli/main.ts seed --email "$E2E_EMAIL" --password "$E2E_PASSWORD" >/dev/null
# A week, so the trips report finds a weekday even when the run falls on a weekend.
npx tsx src/cli/main.ts demo --units 3 --days 7 >/dev/null
exec node --import tsx src/index.ts
