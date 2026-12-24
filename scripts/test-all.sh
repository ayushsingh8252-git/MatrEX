#!/usr/bin/env bash
# Every MATRIX check in one run, isolated from the real world:
#   - test-only keys and mock AI / SMTP / Telegram servers, never the real .env
#   - CRAWL_ENABLED=false: no real job sources or career pages are fetched
#   - the nightly readiness check of real forms deferred (CANARY_FIRST_SECONDS),
#     except in the reliability stack, whose only live jobs are its own fixtures
#   - worker suites run inside the worker image with --network none
# At the end it shows a summary and confirms nothing reached a real site.
#
#   bash scripts/test-all.sh            # Git Bash on Windows works; MATRIX_ROOT=<repo> when run from a copy
#
# Needs Docker and Node. Stacks run one after another on port 8080 (or
# TEST_API_PORT, to run beside a development stack that has 8080); each is
# removed with its database afterwards. A log goes to test-all.log.
set -u
cd "${MATRIX_ROOT:-$(dirname "$0")/..}"
ROOT="$(pwd)"
LOG="$ROOT/test-all.log"
: >"$LOG"
TMP="${TEST_ALL_TMP:-/tmp/matrix-test-all}"
case "$(uname -s)" in MINGW* | MSYS*) TMP="${TEST_ALL_TMP:-C:/Users/Public/matrix-test-all}"; HOSTROOT="$(pwd -W)" ;; *) HOSTROOT="$ROOT" ;; esac
mkdir -p "$TMP"
export MSYS_NO_PATHCONV=1
RESULTS=()
FAILED=0
PORT="${TEST_API_PORT:-8080}"
API="http://localhost:$PORT"

note() { printf '\n=== %s\n' "$*" | tee -a "$LOG"; }
# run NAME COMMAND...: runs it, keeps its last lines, records pass/fail
run() {
  local name="$1"
  shift
  note "$name"
  local out="$TMP/$(echo "$name" | tr ' /' '__').out"
  if "$@" >"$out" 2>&1; then
    RESULTS+=("PASS  $name  $(grep -E 'passed|test result|failed' "$out" | tail -1)")
  else
    RESULTS+=("FAIL  $name  $(grep -E 'passed|test result|failed|FAIL' "$out" | tail -1)")
    FAILED=$((FAILED + 1))
    grep -E 'FAIL|panicked|error' "$out" | head -20 | tee -a "$LOG"
  fi
  tail -5 "$out" >>"$LOG"
}

wait_api() {
  for _ in $(seq 1 90); do
    curl -sf localhost:$PORT/api/health >/dev/null 2>&1 && return 0
    curl -sf localhost:$PORT/health >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "the API didn't come up" | tee -a "$LOG"
  return 1
}

# stack PROJECT ENVFILE: a fresh stack with the worker
stack_up() {
  docker compose -p "$1" --env-file "$2" --profile worker down -v >/dev/null 2>&1
  # Docker Desktop sometimes drops a long build (EOF): one more try
  docker compose -p "$1" --env-file "$2" --profile worker up --build -d >>"$LOG" 2>&1 ||
    docker compose -p "$1" --env-file "$2" --profile worker up --build -d >>"$LOG" 2>&1 || return 1
  wait_api
}
stack_down() {
  # what the stack fetched from outside, for the isolation check below
  docker logs "$1-worker-1" 2>&1 | grep 'readiness ' >"$TMP/$1.readiness" || true
  docker logs "$1-api-1" 2>&1 | grep -E 'crawl [0-9]+:|contacts: [0-9]+ companies' >"$TMP/$1.crawl" || true
  docker compose -p "$1" --env-file "$2" --profile worker down -v >>"$LOG" 2>&1
}

COMMON="API_PORT=$PORT
WORKER_TOKEN=e2e-worker-token-0123456789abcdefghij
WORKER_ALLOW_HOSTS=host.docker.internal
INTAKE_ALLOW_HOSTS=host.docker.internal
ADMIN_TOKEN=e2e-admin-token-0123456789
CRAWL_ENABLED=false
SMTP_URL=smtp://host.docker.internal:2525
SMTP_FROM=apply@matrix.test
TELEGRAM_BOT_TOKEN=123456:e2e-test-token-not-a-real-bot-token-000
TELEGRAM_BOT_USERNAME=matrix_test_bot
TELEGRAM_API_BASE=http://host.docker.internal:8099"
printf '%s\nCANARY_FIRST_SECONDS=9999999\nANTHROPIC_API_KEY=test-key-not-real\nANTHROPIC_BASE_URL=http://host.docker.internal:8098\n' "$COMMON" >"$TMP/claude.env"
printf '%s\nCANARY_FIRST_SECONDS=5\n' "$COMMON" >"$TMP/reliability.env"
printf '%s\nCANARY_FIRST_SECONDS=9999999\nGROQ_API_KEY=test-key-not-real\nGROQ_BASE_URL=http://host.docker.internal:18090\n' "$COMMON" >"$TMP/groq.env"
printf '%s\nCANARY_FIRST_SECONDS=9999999\nALERT_WEBHOOK_URL=http://host.docker.internal:18095/hook\nALERT_INTERVAL_SECS=5\nALERT_WORKER_OFFLINE_SECS=30\nALERT_QUEUE_STUCK_SECS=30\nSIGNUP_ALLOWED_EMAILS=@example.com\n' "$COMMON" >"$TMP/ops.env"

# 1. code without services
run "Rust unit tests" docker run --rm -v "$HOSTROOT/server:/src" -v matrix-cargo-registry:/usr/local/cargo/registry \
  -v matrix-cargo-target-test:/target -e CARGO_TARGET_DIR=/target -w /src rust:1-bookworm cargo test --locked
run "Web build and typecheck" npm run build
run "Form filler fixtures" node scripts/fill-fixtures.mjs
run "Host health check (deploy/healthcheck.sh)" node scripts/healthcheck-e2e.mjs
note "worker image"
docker build -q -f worker/Dockerfile -t matrix-worker . >>"$LOG" 2>&1 || { RESULTS+=("FAIL  worker image build"); FAILED=$((FAILED + 1)); }
run "Browser egress security" node scripts/egress-e2e.mjs
run "ATS regression (vendor mocks)" node scripts/ats-regression.mjs
note "web image"
docker build -q -f deploy/web.Dockerfile -t matrix-web . >>"$LOG" 2>&1 || { RESULTS+=("FAIL  web image build"); FAILED=$((FAILED + 1)); }

# 2. the cloud browser, AI drafts, the extension, limits (mock Claude)
note "stack: mock Claude"
if stack_up mxall-e2e "$TMP/claude.env"; then
  export COMPOSE_PROJECT_NAME=mxall-e2e
  run "API smoke" node scripts/api-smoke.mjs "$API"
  run "Student isolation" node scripts/isolation-e2e.mjs "$API"
  run "Web headers and CSP (built app, Chromium)" node scripts/csp-e2e.mjs
  run "Cloud browser end to end" node scripts/browser-e2e.mjs "$API"
  run "AI email drafts end to end" node scripts/llm-e2e.mjs "$API"
  run "Extension end to end" node scripts/extension-e2e.mjs "$API"
  run "Limits end to end" node scripts/limits-e2e.mjs "$API"
  # last: it leaves candidates' own pasted jobs open
  run "Apply Anywhere end to end" node scripts/apply-anywhere-e2e.mjs "$API"
  unset COMPOSE_PROJECT_NAME
else
  RESULTS+=("FAIL  stack with mock Claude didn't start"); FAILED=$((FAILED + 1))
fi
stack_down mxall-e2e "$TMP/claude.env"

# 3. honesty under failure: sign-ins, crashes, duplicates, readiness audit
note "stack: reliability"
if stack_up mxall-rel-e2e "$TMP/reliability.env"; then
  COMPOSE_PROJECT_NAME=mxall-rel-e2e run "Reliability end to end" node scripts/reliability-e2e.mjs "$API"
else
  RESULTS+=("FAIL  reliability stack didn't start"); FAILED=$((FAILED + 1))
fi
stack_down mxall-rel-e2e "$TMP/reliability.env"

# 4. every feature once (mock Groq)
note "stack: mock Groq"
node scripts/mock-groq.mjs 18090 >"$TMP/mock-groq.out" 2>&1 &
GROQ_PID=$!
if stack_up mxall-groq-e2e "$TMP/groq.env"; then
  COMPOSE_PROJECT_NAME=mxall-groq-e2e run "Feature smoke" node scripts/feature-smoke.mjs "$API"
else
  RESULTS+=("FAIL  stack with mock Groq didn't start"); FAILED=$((FAILED + 1))
fi
stack_down mxall-groq-e2e "$TMP/groq.env"
kill "$GROQ_PID" 2>/dev/null

# 5. operations alerts: stops the worker and the database on purpose
note "stack: operations alerts"
if stack_up mxall-ops-e2e "$TMP/ops.env"; then
  COMPOSE_PROJECT_NAME=mxall-ops-e2e run "Operations alerts end to end" node scripts/ops-e2e.mjs "$API"
  # after ops-e2e: it backs up and restores the students that suite created
  COMPOSE_PROJECT_NAME=mxall-ops-e2e run "Backups: dump, S3 copy, restore checks" node scripts/backup-e2e.mjs
else
  RESULTS+=("FAIL  operations stack didn't start"); FAILED=$((FAILED + 1))
fi
stack_down mxall-ops-e2e "$TMP/ops.env"

# 6. nothing reached a real site
note "isolation"
crawled=$(cat "$TMP"/*.crawl 2>/dev/null | wc -l)
outside=$(cat "$TMP"/mxall-e2e.readiness "$TMP"/mxall-groq-e2e.readiness "$TMP"/mxall-ops-e2e.readiness 2>/dev/null | wc -l)
if [ "$crawled" -eq 0 ] && [ "$outside" -eq 0 ]; then
  RESULTS+=("PASS  isolation: no crawl, no readiness check of real forms")
else
  RESULTS+=("FAIL  isolation: $crawled crawl lines, $outside readiness checks outside the reliability stack")
  FAILED=$((FAILED + 1))
fi

printf '\n================ summary ================\n' | tee -a "$LOG"
printf '%s\n' "${RESULTS[@]}" | tee -a "$LOG"
printf '%s failed\n' "$FAILED" | tee -a "$LOG"
exit $((FAILED > 0))
