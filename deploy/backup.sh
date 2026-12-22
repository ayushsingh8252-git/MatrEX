#!/usr/bin/env bash
# Nightly backup of the database and uploaded resumes, to local disk and S3.
# Installed by deploy/install-ops-cron.sh (02:30 UTC every night); by hand:
#   crontab -e  →  30 2 * * * /home/ubuntu/matrix/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
# S3 needs the AWS CLI and an IAM role on the instance that may write to $BACKUP_BUCKET.
# On success it writes $DIR/last-success (deploy/healthcheck.sh alerts when it gets old);
# deploy/verify-backup.sh restores the newest dump to prove it is usable.
set -euo pipefail
cd "$(dirname "$0")/.."
BACKUP_BUCKET=$(grep -E '^BACKUP_BUCKET=' .env | cut -d= -f2- || true)
DIR="${BACKUP_DIR:-$HOME/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
STAMP=$(date -u +%Y%m%d-%H%M%S)
mkdir -p "$DIR"
chmod 700 "$DIR" # dumps hold candidates' personal data
compose=${COMPOSE:-"docker compose -f docker-compose.yml -f docker-compose.prod.yml"}

# Database: a consistent dump while it runs. Written under a temporary name
# first, so a failed dump never looks like a good one.
$compose exec -T db pg_dump -U matrix -d matrix --format=custom > "$DIR/db-$STAMP.dump.part"
# The dump's own table of contents must read back, and must hold the migrations
# table. Read by the database container's own pg_restore, so always the
# server's version (an older pg_restore refuses a newer archive format).
$compose exec -T db pg_restore --list < "$DIR/db-$STAMP.dump.part" | grep -q "_sqlx_migrations" \
  || { echo "$(date -u) backup $STAMP FAILED: the dump doesn't read back"; rm -f "$DIR/db-$STAMP.dump.part"; exit 1; }
mv "$DIR/db-$STAMP.dump.part" "$DIR/db-$STAMP.dump"
# Resumes and screenshots.
$compose exec -T api tar -C /data -czf - uploads > "$DIR/uploads-$STAMP.tgz.part"
tar -tzf - < "$DIR/uploads-$STAMP.tgz.part" > /dev/null # from stdin: a path with a colon would read as a remote host
mv "$DIR/uploads-$STAMP.tgz.part" "$DIR/uploads-$STAMP.tgz"
chmod 600 "$DIR/db-$STAMP.dump" "$DIR/uploads-$STAMP.tgz"

if [ -n "$BACKUP_BUCKET" ]; then
  aws s3 cp "$DIR/db-$STAMP.dump" "s3://$BACKUP_BUCKET/db/" --sse AES256 --only-show-errors
  aws s3 cp "$DIR/uploads-$STAMP.tgz" "s3://$BACKUP_BUCKET/uploads/" --sse AES256 --only-show-errors
fi
# Keep a week on the server (BACKUP_KEEP_DAYS); S3 keeps what its lifecycle rule says.
find "$DIR" -type f \( -name 'db-*.dump' -o -name 'uploads-*.tgz' -o -name '*.part' \) -mtime +"$KEEP_DAYS" -delete
date -u +%s > "$DIR/last-success"
echo "$(date -u) backup $STAMP done ($(wc -c < "$DIR/db-$STAMP.dump") bytes database, $(wc -c < "$DIR/uploads-$STAMP.tgz") bytes uploads${BACKUP_BUCKET:+, copied to S3})"
