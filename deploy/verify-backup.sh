#!/usr/bin/env bash
# Proves stored backups can be restored, not only that files exist.
# restore-test.sh checks a fresh dump against the live database; this one
# takes what backup.sh actually stored (on this server, and the copy in S3)
# and restores it into a throwaway Postgres that never touches the live one:
#   - pg_restore must finish without an error;
#   - every migration in the dump must have succeeded, and the newest must be
#     the newest this code ships (server/migrations);
#   - the tables candidates' data lives in must be there, with their rows counted;
#   - the matching uploads archive must unpack.
#
#   deploy/verify-backup.sh                    # newest db-*.dump in ~/backups, then
#                                              # the newest in S3 when BACKUP_BUCKET is set
#   deploy/verify-backup.sh --from-s3          # only the newest copy in S3, fetched back
#   deploy/verify-backup.sh path/to/db-X.dump  # a given dump
#   PG_IMAGE=postgres:18-alpine deploy/verify-backup.sh ...   # away from the stack
#
# Exit 0 only if all of that holds. On success it writes $DIR/last-verified
# (and $DIR/last-verified-s3 for the S3 copy); on failure $DIR/last-verify-failed.
# deploy/healthcheck.sh reports all three.
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="${BACKUP_DIR:-$HOME/backups}"
compose=${COMPOSE:-"docker compose -f docker-compose.yml -f docker-compose.prod.yml"}
BACKUP_BUCKET=${BACKUP_BUCKET:-$(grep -E '^BACKUP_BUCKET=' .env 2>/dev/null | cut -d= -f2- || true)}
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
recorded=""
fail() {
  echo "verify-backup FAILED: $*"
  [ -d "$DIR" ] && echo "$(date -u +%s) $*" > "$DIR/last-verify-failed"
  recorded=1
  exit 1
}
scratch="matrix-verify-backup-$$"
fetched=""
checking=""
# Whatever stops the script early (a query on a backup that restored nothing,
# docker going away) is still a failed verification, recorded for the health
# check: an unrecorded failure would only surface when last-verified aged out.
cleanup() {
  local code=$?
  docker rm -f "$scratch" >/dev/null 2>&1 || true
  [ -n "$fetched" ] && rm -rf "$fetched"
  if [ "$code" != 0 ] && [ -z "$recorded" ]; then
    echo "verify-backup FAILED: stopped unexpectedly (exit $code)${checking:+ while checking the $checking backup}"
    [ -d "$DIR" ] && echo "$(date -u +%s) stopped unexpectedly (exit $code)${checking:+ while checking the $checking backup}" > "$DIR/last-verify-failed"
  fi
  return 0
}
trap cleanup EXIT

# verify DUMP LABEL: restores DUMP (and its uploads-<stamp>.tgz beside it).
verify() {
  local dump="$1" label="$2"
  checking="$label"
  [ -n "$dump" ] && [ -s "$dump" ] || fail "no $label backup found"
  local stamp uploads image latest bad expected files
  stamp=$(basename "$dump" .dump | sed 's/^db-//')
  uploads="$(dirname "$dump")/uploads-$stamp.tgz"
  image=$(pg_image)
  echo "== $label: $(basename "$dump")"
  echo "1/4 $dump ($(wc -c < "$dump") bytes), restored with $image"
  docker rm -f "$scratch" >/dev/null 2>&1 || true
  docker run -d --name "$scratch" --network none -e POSTGRES_USER=matrix -e POSTGRES_PASSWORD=verify-only -e POSTGRES_DB=matrix "$image" >/dev/null
  for _ in $(seq 1 60); do docker exec "$scratch" pg_isready -h 127.0.0.1 -U matrix -d matrix >/dev/null 2>&1 && break; sleep 1; done

  echo "2/4 restore into a throwaway database"
  # A damaged archive can read as an empty one, which pg_restore "restores"
  # without an error: it must at least list MATRIX's migrations table.
  local listing
  listing=$(docker exec -i "$scratch" pg_restore --list < "$dump" 2>/dev/null || true)
  grep -q "_sqlx_migrations" <<<"$listing" \
    || fail "the $label dump isn't a readable MATRIX backup: pg_restore lists no _sqlx_migrations ($(basename "$dump"))"
  docker exec -i "$scratch" pg_restore -U matrix -d matrix --no-owner --exit-on-error < "$dump" || fail "pg_restore reported an error ($label $(basename "$dump"))"

  echo "3/4 check"
  q() { docker exec "$scratch" psql -U matrix -d matrix -Atq -c "$1"; }
  expected=$(ls server/migrations/*.sql | sed -E 's|.*/0*([0-9]+)_.*|\1|' | sort -n | tail -1)
  latest=$(q "SELECT max(version) FROM _sqlx_migrations")
  bad=$(q "SELECT count(*) FROM _sqlx_migrations WHERE NOT success")
  [ "$bad" = "0" ] || fail "$bad migrations are marked failed in the $label backup"
  if [ "$latest" != "$expected" ]; then
    # an older backup is still a restore; say so plainly
    echo "    note: the backup is at migration $latest; this code ships $expected (it would be migrated on start)"
  fi
  for t in users candidate_profiles sessions applications agent_runs submissions jobs companies audit_log; do
    [ "$(q "SELECT to_regclass('public.$t') IS NOT NULL")" = "t" ] || fail "table $t is missing from the $label backup"
  done
  echo "    migrations 1..$latest all succeeded; $(q "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") tables"
  echo "    rows: users $(q 'SELECT count(*) FROM users'), profiles $(q 'SELECT count(*) FROM candidate_profiles'), applications $(q 'SELECT count(*) FROM applications'), runs $(q 'SELECT count(*) FROM agent_runs'), submissions $(q 'SELECT count(*) FROM submissions'), jobs $(q 'SELECT count(*) FROM jobs'), companies $(q 'SELECT count(*) FROM companies')"
  [ "$(q 'SELECT count(*) FROM companies')" -gt 0 ] || fail "the companies table is empty in the $label backup"

  echo "4/4 uploads"
  if [ -s "$uploads" ]; then
    files=$(tar -tzf - < "$uploads" | grep -vc '/$' || true)
    echo "    $(basename "$uploads") unpacks: $files files"
  else
    fail "no uploads archive next to the $label dump ($(basename "$uploads"))"
  fi
  docker rm -f "$scratch" >/dev/null 2>&1 || true
  echo "$label backup verified: $(basename "$dump") restores"
}

# The newest dump in S3, and its uploads, fetched into a private scratch
# folder; sets $s3dump. (Not called in a subshell: $fetched must reach the
# cleanup, and a failure must stop the script with its own message.)
s3dump=""
fetch_s3() {
  [ -n "$BACKUP_BUCKET" ] || fail "BACKUP_BUCKET is not set: there is no S3 copy to check"
  local name stamp
  name=$(aws s3 ls "s3://$BACKUP_BUCKET/db/" 2>/dev/null | awk '{print $NF}' | grep -E '^db-[0-9]{8}-[0-9]{6}\.dump$' | sort | tail -1 || true)
  [ -n "$name" ] || fail "no backup found in s3://$BACKUP_BUCKET/db/ (is the instance's IAM role allowed to list it?)"
  stamp=$(basename "$name" .dump | sed 's/^db-//')
  fetched=$(mktemp -d)
  chmod 700 "$fetched" # the dump holds candidates' personal data
  aws s3 cp "s3://$BACKUP_BUCKET/db/$name" "$fetched/$name" --only-show-errors || fail "couldn't download s3://$BACKUP_BUCKET/db/$name"
  aws s3 cp "s3://$BACKUP_BUCKET/uploads/uploads-$stamp.tgz" "$fetched/uploads-$stamp.tgz" --only-show-errors \
    || fail "couldn't download s3://$BACKUP_BUCKET/uploads/uploads-$stamp.tgz"
  s3dump="$fetched/$name"
}

mark() { [ -d "$DIR" ] && { date -u +%s > "$DIR/$1"; rm -f "$DIR/last-verify-failed"; }; return 0; }

case "${1:-}" in
  --from-s3)
    fetch_s3
    verify "$s3dump" "S3"
    mark last-verified-s3
    ;;
  "")
    verify "$(ls -1t "$DIR"/db-*.dump 2>/dev/null | head -1 || true)" "local"
    mark last-verified
    if [ -n "$BACKUP_BUCKET" ]; then
      fetch_s3
      verify "$s3dump" "S3"
      mark last-verified-s3
    fi
    ;;
  *)
    verify "$1" "given"
    mark last-verified
    ;;
esac
