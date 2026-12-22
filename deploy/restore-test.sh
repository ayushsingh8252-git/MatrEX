#!/usr/bin/env bash
# Proves a backup can be restored (audit MX-33), without touching the live
# database: dumps it the way backup.sh does, restores the dump into a fresh,
# throwaway Postgres container, and compares every table's row count and the
# migration history. Also checks the uploads archive unpacks.
#
#   deploy/restore-test.sh                          # production compose files
#   COMPOSE="docker compose -p mxv2smoke" deploy/restore-test.sh   # another stack
#
# Exit 0 only if every table matches.
set -euo pipefail
cd "$(dirname "$0")/.."
compose=${COMPOSE:-"docker compose -f docker-compose.yml -f docker-compose.prod.yml"}
# The live database's own image, so the restore runs on the server's version
# (an older pg_restore refuses a newer archive format); else the one
# docker-compose.yml names.
pg_image() {
  local id img
  id=$($compose ps -q db 2>/dev/null | head -1 || true)
  img=$([ -n "$id" ] && docker inspect --format '{{.Config.Image}}' "$id" 2>/dev/null || true)
  [ -n "$img" ] || img=$(grep -m1 -oE 'postgres:[0-9A-Za-z._-]+' docker-compose.yml || true)
  echo "${PG_IMAGE:-${img:-postgres:17-alpine}}"
}
work=$(mktemp -d)
scratch="matrix-restore-test-$$"
cleanup() { docker rm -f "$scratch" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT

echo "1/5 dump (as backup.sh)"
$compose exec -T db pg_dump -U matrix -d matrix --format=custom > "$work/db.dump"
$compose exec -T api tar -C /data -czf - uploads > "$work/uploads.tgz"
echo "    db.dump $(wc -c < "$work/db.dump") bytes, uploads.tgz $(wc -c < "$work/uploads.tgz") bytes"

image=$(pg_image)
echo "2/5 fresh database ($image)"
docker run -d --name "$scratch" -e POSTGRES_USER=matrix -e POSTGRES_PASSWORD=restore-test -e POSTGRES_DB=matrix "$image" >/dev/null
# TCP: the image's temporary init server listens on the socket only
for _ in $(seq 1 60); do docker exec "$scratch" pg_isready -h 127.0.0.1 -U matrix -d matrix >/dev/null 2>&1 && break; sleep 1; done


echo "3/5 restore"
docker exec -i "$scratch" pg_restore -U matrix -d matrix --no-owner --exit-on-error < "$work/db.dump"

echo "4/5 compare"
counts=$(cat <<'SQL'
SELECT string_agg(format('%s=%s', t, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I', t), false, true, '')))[1]::text), E'\n' ORDER BY t)
FROM (SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public') s
SQL
)
$compose exec -T db psql -U matrix -d matrix -At -c "$counts" > "$work/live.txt"
docker exec "$scratch" psql -U matrix -d matrix -At -c "$counts" > "$work/restored.txt"
migrations="SELECT string_agg(version::text, ',' ORDER BY version) FROM _sqlx_migrations WHERE success"
live_m=$($compose exec -T db psql -U matrix -d matrix -At -c "$migrations")
restored_m=$(docker exec "$scratch" psql -U matrix -d matrix -At -c "$migrations")
tables=$(wc -l < "$work/live.txt")
if ! diff "$work/live.txt" "$work/restored.txt" >/dev/null; then
  echo "FAIL: row counts differ (rows written during the dump show here too):"
  diff "$work/live.txt" "$work/restored.txt" || true
  exit 1
fi
[ "$live_m" = "$restored_m" ] || { echo "FAIL: migration history differs"; exit 1; }
# Contents, not just counts: an md5 of every row of every table, in order.
sums=$(cat <<'SQL'
SELECT string_agg(format('%s=%s', t, (xpath('/row/h/text()', query_to_xml(format('SELECT md5(COALESCE(string_agg(x::text, chr(10) ORDER BY x::text), '''')) AS h FROM %I x', t), false, true, '')))[1]::text), E'\n' ORDER BY t)
FROM (SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public') s
SQL
)
$compose exec -T db psql -U matrix -d matrix -At -c "$sums" > "$work/live.sum"
docker exec "$scratch" psql -U matrix -d matrix -At -c "$sums" > "$work/restored.sum"
if ! diff "$work/live.sum" "$work/restored.sum" >/dev/null; then
  echo "FAIL: table contents differ (rows written during the dump show here too):"
  diff "$work/live.sum" "$work/restored.sum" | head -20 || true
  exit 1
fi
echo "    $tables tables, every row count and every table's contents equal; migrations ${restored_m##*,} of ${live_m##*,}"

echo "5/5 uploads archive"
mkdir "$work/uploads" && tar -xzf "$work/uploads.tgz" -C "$work/uploads"
echo "    $(find "$work/uploads" -type f | wc -l) files unpacked"
echo "restore test passed"
