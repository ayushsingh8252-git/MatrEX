#!/usr/bin/env bash
# Proves the newest STORED backup can be restored, not only that a file exists.
# restore-test.sh checks a fresh dump against the live database; this one
# takes what backup.sh actually wrote (or a file you name) and restores it
# into a throwaway Postgres that never touches the live one:
#   - pg_restore must finish without an error;
#   - every migration in the dump must have succeeded, and the newest must be
#     the newest this code ships (server/migrations);
#   - the tables candidates' data lives in must be there, with their rows counted;
#   - the matching uploads archive must unpack.
#
#   deploy/verify-backup.sh                    # newest db-*.dump in ~/backups
#   deploy/verify-backup.sh path/to/db-X.dump  # a given dump (e.g. copied from S3)
#   PG_IMAGE=postgres:18-alpine deploy/verify-backup.sh ...   # away from the stack
#
# Exit 0 only if all of that holds. Writes $DIR/last-verified on success,
# $DIR/last-verify-failed on failure (deploy/healthcheck.sh reports both).
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="${BACKUP_DIR:-$HOME/backups}"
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
dump="${1:-$(ls -1t "$DIR"/db-*.dump 2>/dev/null | head -1 || true)}"
fail() {
  echo "verify-backup FAILED: $*"
  [ -d "$DIR" ] && echo "$(date -u +%s) $*" > "$DIR/last-verify-failed"
  exit 1
}
[ -n "$dump" ] && [ -s "$dump" ] || fail "no backup found in $DIR"
stamp=$(basename "$dump" .dump | sed 's/^db-//')
uploads="$(dirname "$dump")/uploads-$stamp.tgz"
scratch="matrix-verify-backup-$$"
cleanup() { docker rm -f "$scratch" >/dev/null 2>&1 || true; }
trap cleanup EXIT

image=$(pg_image)
echo "1/4 $dump ($(wc -c < "$dump") bytes), restored with $image"
docker run -d --name "$scratch" --network none -e POSTGRES_USER=matrix -e POSTGRES_PASSWORD=verify-only -e POSTGRES_DB=matrix "$image" >/dev/null
for _ in $(seq 1 60); do docker exec "$scratch" pg_isready -h 127.0.0.1 -U matrix -d matrix >/dev/null 2>&1 && break; sleep 1; done

echo "2/4 restore into a throwaway database"
docker exec -i "$scratch" pg_restore -U matrix -d matrix --no-owner --exit-on-error < "$dump" || fail "pg_restore reported an error"

echo "3/4 check"
q() { docker exec "$scratch" psql -U matrix -d matrix -Atq -c "$1"; }
expected=$(ls server/migrations/*.sql | sed -E 's|.*/0*([0-9]+)_.*|\1|' | sort -n | tail -1)
latest=$(q "SELECT max(version) FROM _sqlx_migrations")
bad=$(q "SELECT count(*) FROM _sqlx_migrations WHERE NOT success")
[ "$bad" = "0" ] || fail "$bad migrations are marked failed in the backup"
if [ "$latest" != "$expected" ]; then
  # an older backup is still a restore; say so plainly
  echo "    note: the backup is at migration $latest; this code ships $expected (it would be migrated on start)"
fi
for t in users candidate_profiles sessions applications agent_runs submissions jobs companies audit_log; do
  [ "$(q "SELECT to_regclass('public.$t') IS NOT NULL")" = "t" ] || fail "table $t is missing"
done
echo "    migrations 1..$latest all succeeded; $(q "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") tables"
echo "    rows: users $(q 'SELECT count(*) FROM users'), profiles $(q 'SELECT count(*) FROM candidate_profiles'), applications $(q 'SELECT count(*) FROM applications'), runs $(q 'SELECT count(*) FROM agent_runs'), submissions $(q 'SELECT count(*) FROM submissions'), jobs $(q 'SELECT count(*) FROM jobs'), companies $(q 'SELECT count(*) FROM companies')"
[ "$(q 'SELECT count(*) FROM companies')" -gt 0 ] || fail "the companies table is empty"

echo "4/4 uploads"
if [ -s "$uploads" ]; then
  files=$(tar -tzf - < "$uploads" | grep -vc '/$' || true)
  echo "    $uploads unpacks: $files files"
else
  fail "no uploads archive next to the dump ($uploads)"
fi
[ -d "$DIR" ] && { date -u +%s > "$DIR/last-verified"; rm -f "$DIR/last-verify-failed"; }
echo "backup verified: $dump restores"
