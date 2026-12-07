#!/usr/bin/env bash
# Nightly backup of the database and uploaded resumes, to local disk and S3.
#   crontab -e  →  30 2 * * * /home/ubuntu/matrix/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
# Needs the AWS CLI and an IAM role on the instance that may write to $BACKUP_BUCKET.
set -euo pipefail
cd "$(dirname "$0")/.."
BACKUP_BUCKET=$(grep -E '^BACKUP_BUCKET=' .env | cut -d= -f2- || true)
DIR="$HOME/backups"
STAMP=$(date -u +%Y%m%d-%H%M%S)
mkdir -p "$DIR"
compose="docker compose -f docker-compose.yml -f docker-compose.prod.yml"

# Database: a consistent dump while it runs.
$compose exec -T db pg_dump -U matrix -d matrix --format=custom > "$DIR/db-$STAMP.dump"
# Resumes and screenshots.
$compose exec -T api tar -C /data -czf - uploads > "$DIR/uploads-$STAMP.tgz"

if [ -n "$BACKUP_BUCKET" ]; then
  aws s3 cp "$DIR/db-$STAMP.dump" "s3://$BACKUP_BUCKET/db/" --sse AES256 --only-show-errors
  aws s3 cp "$DIR/uploads-$STAMP.tgz" "s3://$BACKUP_BUCKET/uploads/" --sse AES256 --only-show-errors
fi
# Keep a week on the server; S3 keeps what its lifecycle rule says.
find "$DIR" -type f -mtime +7 -delete
echo "$(date -u) backup $STAMP done"
