#!/usr/bin/env bash
# Host-level checks the API can't make about itself, every 5 minutes from cron
# (deploy/install-ops-cron.sh). It alerts through the same channels as the
# API's own alerts (server/src/alerts.rs), read from .env:
#   ALERT_WEBHOOK_URL                         a webhook taking a JSON POST, and/or
#   TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID (or CANARY_ALERT_CHAT_ID)
#
# Checks:
#   api       https://$DOMAIN/api/health answers 200 with "status":"ok"
#   containers every compose service is running, and healthy where it has a check
#   disk      the root disk is under 85% full (HEALTH_DISK_PCT)
#   backup    the last good backup is under 26 hours old (HEALTH_BACKUP_HOURS)
#   verify    the last restore check of a stored backup passed, within 8 days
#   s3verify  with BACKUP_BUCKET: the S3 copy was fetched back and restored, within 8 days
#
# A problem is sent when it starts, every 6 hours while it lasts, and once
# when it is resolved. State lives in $HEALTH_STATE (default ~/.matrix-health).
#
#   deploy/healthcheck.sh            # check and alert
#   deploy/healthcheck.sh --dry-run  # check and print, send nothing
set -uo pipefail
cd "$(dirname "$0")/.."
DRY=${1:-}
ENV_FILE=${HEALTH_ENV_FILE:-.env} # tests point this at their own file
envv() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
DOMAIN=$(envv DOMAIN)
URL=${HEALTH_URL:-https://$DOMAIN/api/health}
WEBHOOK=$(envv ALERT_WEBHOOK_URL)
BOT=$(envv TELEGRAM_BOT_TOKEN)
CHAT=$(envv ALERT_TELEGRAM_CHAT_ID)
[ -n "$CHAT" ] || CHAT=$(envv CANARY_ALERT_CHAT_ID)
STATE=${HEALTH_STATE:-$HOME/.matrix-health}
BACKUPS=${BACKUP_DIR:-$HOME/backups}
DISK_PCT=${HEALTH_DISK_PCT:-85}
BACKUP_HOURS=${HEALTH_BACKUP_HOURS:-26}
REPEAT=${HEALTH_REPEAT_SECS:-21600}
compose=${COMPOSE:-"docker compose -f docker-compose.yml -f docker-compose.prod.yml"}
mkdir -p "$STATE"
now=$(date -u +%s)
host=${DOMAIN:-$(hostname)}

json_escape() { python3 -c 'import json,sys; print(json.dumps(sys.stdin.read().strip()))' 2>/dev/null || sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/^/"/' -e 's/$/"/'; }
send() {
  local text="[MATRIX $host] $1"
  echo "$text"
  [ "$DRY" = "--dry-run" ] && return 0
  local sent=1
  if [ -n "$WEBHOOK" ]; then
    local j; j=$(printf '%s' "$text" | json_escape)
    curl -fsS --max-time 10 -H 'content-type: application/json' -d "{\"text\":$j,\"content\":$j}" "$WEBHOOK" >/dev/null && sent=0
  fi
  if [ -n "$BOT" ] && [ -n "$CHAT" ]; then
    curl -fsS --max-time 10 "https://api.telegram.org/bot$BOT/sendMessage" --data-urlencode "chat_id=$CHAT" --data-urlencode "text=$text" >/dev/null && sent=0
  fi
  # no channel configured: the log is the alert
  if [ -z "$WEBHOOK" ] && { [ -z "$BOT" ] || [ -z "$CHAT" ]; }; then sent=0; fi
  return $sent
}

# problem KEY MESSAGE: sent when new, then every REPEAT seconds
# (a dry run prints every problem and changes no state)
problem() {
  local f="$STATE/$1"
  if [ "$DRY" = "--dry-run" ]; then send "CRITICAL: $2"; return; fi
  if [ ! -f "$f" ] || [ $((now - $(cat "$f"))) -ge "$REPEAT" ]; then
    send "CRITICAL: $2" && echo "$now" > "$f"
  fi
  touch "$STATE/$1.seen"
}
# fine KEY: resolved if it was open
fine() {
  if [ "$DRY" = "--dry-run" ]; then echo "ok: $1"; return; fi
  if [ -f "$STATE/$1" ]; then
    send "RESOLVED: $1 is fine again." && rm -f "$STATE/$1"
  fi
  rm -f "$STATE/$1.seen"
}

# 1. the API, through Caddy, as a candidate reaches it
# (curl's own errors stay out of the body: the status code is the last line)
body=$(curl -s --max-time 15 -w '\n%{http_code}' "$URL" 2>/dev/null); code=${body##*$'\n'}; body=${body%$'\n'*}
if [ "$code" = "200" ] && printf '%s' "$body" | grep -q '"status":"ok"'; then fine api
elif [ "${code:-000}" = "000" ]; then problem api "$URL didn't answer within 15 seconds (down, or unreachable). Students can't use MATRIX. On the server: $compose ps; $compose logs --tail 100 api"
else problem api "$URL answered $code: $(printf '%s' "$body" | head -c 200). Students can't use MATRIX. On the server: $compose ps; $compose logs --tail 100 api"
fi

# 2. containers
bad=$($compose ps --all --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null | awk '$2 != "running" || ($3 != "" && $3 != "healthy") {print $1 " (" $2 ($3 != "" ? ", " $3 : "") ")"}' | paste -sd, -)
if [ -z "$bad" ]; then fine containers; else problem containers "not running or unhealthy: $bad"; fi

# 3. disk
# capacity is the next-to-last column (a filesystem name may hold spaces)
used=$(df -P / | awk 'NR==2 {gsub("%","",$(NF-1)); print $(NF-1)}')
if [ "${used:-0}" -lt "$DISK_PCT" ]; then fine disk; else problem disk "the server's disk is ${used}% full (alert at ${DISK_PCT}%). Old backups: $BACKUPS; Docker: docker system df"; fi

# 4. backups
if [ -f "$BACKUPS/last-success" ] && [ $((now - $(cat "$BACKUPS/last-success"))) -lt $((BACKUP_HOURS * 3600)) ]; then fine backup
else
  last=$([ -f "$BACKUPS/last-success" ] && date -u -d "@$(cat "$BACKUPS/last-success")" '+%Y-%m-%d %H:%M UTC' || echo never)
  problem backup "no good backup in the last $BACKUP_HOURS hours (last: $last). Run deploy/backup.sh and read ~/backup.log"
fi
if [ -f "$BACKUPS/last-verify-failed" ]; then problem verify "the last restore check of a stored backup failed: $(cut -d' ' -f2- "$BACKUPS/last-verify-failed"). Run deploy/verify-backup.sh"
elif [ -f "$BACKUPS/last-verified" ] && [ $((now - $(cat "$BACKUPS/last-verified"))) -lt $((8 * 86400)) ]; then fine verify
else problem verify "no stored backup was restore-checked in the last 8 days. Run deploy/verify-backup.sh"
fi
# the S3 copy, when there is one, must have been fetched back and restored too
if [ -n "$(envv BACKUP_BUCKET)" ]; then
  if [ -f "$BACKUPS/last-verified-s3" ] && [ $((now - $(cat "$BACKUPS/last-verified-s3"))) -lt $((8 * 86400)) ]; then fine s3verify
  else problem s3verify "the S3 copy of the backups wasn't fetched back and restore-checked in the last 8 days. Run deploy/verify-backup.sh --from-s3"
  fi
fi
exit 0
