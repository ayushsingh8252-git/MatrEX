# Monitoring and alerting

**Status: no outside monitor is active. Alert delivery is untested in production.**
- Both need things only the owner can give: a monitoring account or a merge to `main`, and an alert destination.
- Production is also unreachable, so nothing can be watched yet.
- No email, phone number or chat id was invented for this document.

The outage of 23 December went unnoticed because every check runs on the server itself. When the whole server is unreachable, nothing reports it.

## 1. The three layers

| Layer | Runs where | Sees | Status |
|---|---|---|---|
| **A. Outside monitor** | Outside AWS | The site and API unreachable, slow, unhealthy; the certificate expiring | **Prepared, not active** (§2) |
| **B. The API's own alerts** (`server/src/alerts.rs`, every `ALERT_INTERVAL_SECS`) | In the API | Database down, worker silent, stuck queue, failing browser tasks, unknown submission outcomes, AI failing / quota / allowance, sign-in anomalies, emergency stops in force | In the code. Production runs the 19 December code, which has none of the 23 December additions |
| **C. Host checks** (`deploy/healthcheck.sh`, cron every 5 minutes) | On the server | API not answering locally, containers down or unhealthy, disk ≥ 85%, no backup in 26 h, restore check failed or older than 8 days, S3 copy not verified (FX-27) | In the code; **not installed** on production (`deploy/install-ops-cron.sh` not run) |

Layers B and C send to `ALERT_WEBHOOK_URL` (Slack, Discord or ntfy) and/or `ALERT_TELEGRAM_CHAT_ID` through the existing bot. `POST /api/admin/alerts/test` sends a test message and reports which channels received it.

## 2. Outside monitoring: what to turn on

**Recommended: UptimeRobot (free tier) or Better Stack, plus the GitHub workflow below as a second opinion.**

1. **UptimeRobot.** This needs your account; I can't create it.
   - Add a *Keyword* monitor on `https://matrix.ayushships.in/api/health`, every 5 minutes. Alert when the keyword `"database":"ok"` is **missing**.
   - Add a second *HTTP(s)* monitor on `https://matrix.ayushships.in/`.
   - Turn on SSL-expiry alerts (14 days).
   - Alert contact: your phone (app push) and your email.
2. **`.github/workflows/uptime.yml`** (new in this branch). Every 10 minutes from GitHub's machines it checks:
   - `/api/health`: HTTP 200, `database: ok`, the cloud browser not `offline`, AI not `paused` or `failing`, and a response in under 3 s;
   - the home page;
   - more than 14 days left on the certificate.

   It alerts through the repository secrets `MONITOR_WEBHOOK_URL` and/or `MONITOR_TELEGRAM_BOT_TOKEN` + `MONITOR_TELEGRAM_CHAT_ID`. Without them, GitHub emails the failed run to you.

   GitHub runs scheduled workflows from `main` only, so it starts after the merge. Test it with Actions → Uptime → Run workflow. GitHub may delay scheduled runs, which is why it is the second opinion, not the first.

`/api/health` now also reports `"ai"` (`ok`, `fallback`, `paused`, `failing`, `stopped`, `not configured`) and `"applying"` (`on`, `stopped`). The HTTP status still depends only on the database.

## 3. Coverage against the brief

| Brief item | Covered by | Status |
|---|---|---|
| Frontend availability | A (home page) | Prepared |
| The Vercel frontend copy (`matr-ex-ayush.vercel.app`) | — | Not monitored. It isn't part of production: it has no API (`PRODUCTION-DEPLOYMENT-REPORT.md` §6) |
| Backend health | A (`/api/health`), C (local) | Prepared / not installed |
| HTTPS certificate | A (14 days) | Prepared |
| API response time | A (> 3 s) | Prepared |
| Database connectivity | A (`database`), B `database` (critical, from memory) | B in code |
| Redis, Celery | — | **Not applicable**: MATRIX has neither. Its background worker is the cloud browser (next row) and the API's own schedulers |
| Worker health | B `worker_offline`; `/api/health` `cloudBrowser` | In code |
| Background task failures | B `queue_stuck`, `browser_failing`, `submission_unknown:{run}` | In code |
| AI provider health | B `ai_failing` (half of ≥ 4 calls in 15 min), `ai_quota`, `ai_budget`; A via `ai` | In code |
| Backup completion | C `backup`, `verify`, `s3verify` | Not installed |
| Disk capacity | C `disk` (≥ 85%) | Not installed |
| Memory utilisation | — | **Gap.** Neither layer reads memory. The worker's out-of-memory failures show up as `browser_failing`. If you choose CloudWatch, its agent can alert at 90% memory; I haven't added that |
| Authentication anomalies | B `auth_anomaly` (new): ≥ 20 failed sign-ins or ≥ 5 wrong admin tokens in 15 min. Counts only, no emails or addresses | In code |
| Unusual API usage | Per-account and per-address limits answer 429 and audit `limit_hit`. There is no alert on volume itself. `GET /api/admin/metrics` shows the trend | Partial |
| Emergency stop in force | B `stopped_automation`, `stopped_ai` (new): repeated while on | In code |

## 4. Test evidence

| What | Where | Result |
|---|---|---|
| A test alert reaches the webhook | `scripts/ops-e2e.mjs` §1 | Passes on the test stack (a stand-in webhook) |
| Worker stopped → critical, back → resolved, sent once | ops-e2e §4 | Passes |
| Database down → critical from memory, back → resolved | ops-e2e §6 | Passes |
| Unknown submission → one alert naming the run, without student data | ops-e2e §5 | Passes |
| Emergency stop → alert; resume → resolved; an API restart keeps the stop | ops-e2e §3b (new) | Passes (ops-e2e 83/83, 24 Dec) |
| Sign-in anomaly, AI allowance spent, stops reported while on | Rust: `many_failed_sign_ins_or_admin_tokens_are_an_anomaly`, `a_spent_allowance_and_emergency_stops_are_reported_while_they_last` | Pass |
| The uptime workflow's check script, production down | Run locally against matrix.ayushships.in (24 Dec) | Exit 1, with "no answer from …/api/health (curl: (28) Connection timed out…); home page: no answer; couldn't read the HTTPS certificate". **The healthy path (jq on a real answer) is untested** until production answers |
| Host checks (disk, backups, S3 copy, API down) | `scripts/healthcheck-e2e.mjs` | 15/15 on the fresh run |
| Delivery to a **real** channel | — | **Not done**: no channel was given. After deploying: `POST /api/admin/alerts/test`, and confirm it arrives |

## 5. What the owner must do

1. Give an alert destination: a webhook URL, or a Telegram chat id for the existing bot. Set it as `ALERT_WEBHOOK_URL` / `ALERT_TELEGRAM_CHAT_ID` in production's `.env`, and as the `MONITOR_*` secrets in GitHub.
2. Create the UptimeRobot (or Better Stack) monitors in §2.
3. After deploying:
   - run `deploy/install-ops-cron.sh`;
   - send the test alert;
   - stop the worker for two minutes and see the alert arrive and resolve.
