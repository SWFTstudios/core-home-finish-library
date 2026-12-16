#!/usr/bin/env bash
# Build or refresh the TEST database used by branch previews (render-portal-db-staging).
#
#   npm run db:staging:setup    first time: schema, migrations 004-017, catalog seed, test accounts
#   npm run db:staging:reseed   later: reload only the catalog seed and the test accounts
#
# Safety: every command goes through wrangler.staging-db.jsonc, which names only the staging database,
# so nothing here can reach production data. Needs a Cloudflare login (`npx wrangler login`) or CLOUDFLARE_API_TOKEN.
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG=wrangler.staging-db.jsonc
DB=render-portal-db-staging
run() { npx wrangler d1 execute "$DB" -c "$CONFIG" --remote "$@"; }
# Seed files are large and an upload sometimes fails with "File could not be uploaded": the SQL is not applied then, so one retry is safe.
run_file() { run --file="$1" || { echo "Retrying $1" >&2; sleep 3; run --file="$1"; }; }

mode="${1:-setup}"

if [ "$mode" = "setup" ]; then
  existing=$(run --json --command "SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'profiles'" | grep -o '"n": *[0-9]*' | grep -o '[0-9]*$' | head -1)
  if [ "${existing:-0}" != "0" ]; then
    echo "The staging database already has tables. Use 'npm run db:staging:reseed' to reload the catalog and test accounts." >&2
    exit 1
  fi
  # schema.sql already includes migrations 002 and 003; 004 onward are applied in order.
  run_file schema.sql
  for f in migrations/004_*.sql migrations/005_*.sql migrations/006_*.sql migrations/007_*.sql migrations/008_*.sql \
           migrations/009_*.sql migrations/010_*.sql migrations/011_*.sql migrations/012_*.sql migrations/013_*.sql \
           migrations/014_*.sql migrations/015_*.sql migrations/016_*.sql migrations/017_*.sql; do
    echo "Applying $f"
    run_file "$f"
  done
elif [ "$mode" != "reseed" ]; then
  echo "Usage: $0 [setup|reseed]" >&2
  exit 2
fi

run_file seed.sql
run_file scripts/seed-demo-users.sql
run_file scripts/seed-staging-test-users.sql
echo "Staging database is ready."
