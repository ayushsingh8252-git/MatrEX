#!/usr/bin/env bash
# Installs MATRIX's scheduled operations in the current user's crontab, once:
#   every 5 minutes   deploy/healthcheck.sh   (API, containers, disk, backup age)
#   02:30 UTC nightly deploy/backup.sh        (database + uploads, local and S3)
#   Sunday 03:30 UTC  deploy/verify-backup.sh (restores the newest local backup,
#                                              then the newest S3 copy when BACKUP_BUCKET is set)
# Logs go to ~/matrix-ops.log. Running it again changes nothing; --remove takes them out.
#
#   deploy/install-ops-cron.sh            # install (or keep) the entries
#   deploy/install-ops-cron.sh --remove   # remove them
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
log="$HOME/matrix-ops.log"
mark="# matrix-ops"
entries=$(cat <<EOF
*/5 * * * * "$root/deploy/healthcheck.sh" >> "$log" 2>&1 $mark
30 2 * * * "$root/deploy/backup.sh" >> "$log" 2>&1 $mark
30 3 * * 0 "$root/deploy/verify-backup.sh" >> "$log" 2>&1 $mark
EOF
)
current=$(crontab -l 2>/dev/null | grep -v "$mark" || true)
if [ "${1:-}" = "--remove" ]; then
  printf '%s\n' "$current" | crontab -
  echo "removed MATRIX's cron entries"
  exit 0
fi
chmod +x "$root"/deploy/*.sh
printf '%s\n%s\n' "$current" "$entries" | sed '/^$/d' | crontab -
echo "installed:"
crontab -l | grep "$mark"
echo "Check now: $root/deploy/healthcheck.sh --dry-run; then $root/deploy/backup.sh && $root/deploy/verify-backup.sh"
