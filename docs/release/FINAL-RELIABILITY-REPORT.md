# Final reliability report: MATRIX `final-release`, 23 December 2026

**Summary.** The application path is honest under failure: it never submits without approval, presses Submit at most once, never retries an ambiguous submission, and tells the student what is known. Operations now has alerts, a worker health check, memory caps, verified backups and a host health check, each tested by deliberately breaking things on a local stack. **None of the operations tooling is installed on the production server yet**, and alert delivery is proven only to a local mock webhook.

## 1. Application execution

| Property | How | Evidence |
|---|---|---|
| Approval enforced on the server | Fill, submit and send endpoints refuse a run without the student's approval on record; the approval covers one exact resume | reliability-e2e: "no approval on record: not submitted", "the approval covers one exact resume"; browser-e2e: "filling refused before approval", "nothing submitted before approval" |
| Submit at most once | A run in `SUBMITTING` can't be claimed again; concurrent attempts race for one lease | reliability-e2e: "three at once: one may press Submit", "and it isn't submitted a second time"; browser-e2e: "embedded form submitted once" |
| Ambiguous outcomes | A page that broke after Submit is `unknown`, never pressed again, and nothing happens to it until the student answers | reliability-e2e: "a page that broke after Submit: outcome unknown", "an unknown outcome is never pressed again", "not sent again until they answer" |
| No automatic retry of a submission | Only the student's "it didn't go through" makes it eligible again; both attempts stay on record | reliability-e2e: "“it didn't go through” → failed, back to the candidate", "both attempts are on record" |
| Evidence before "verified" | "Submitted" without the employer's words is `unconfirmed`; the server accepting an email is not delivery | reliability-e2e: "“submitted” without evidence is unverified", "the server taking it isn't called verified" |
| Leases and stale runs | A browser lost before Submit is handed back with nothing sent; the lease sweep resumes or ends stale runs | reliability-e2e: "a browser lost before Submit, every attempt: handed back, nothing sent" |
| Atomic status and steps | A run's status and the steps that explain it are written in one transaction (merged from `master-execution`); `browser_self` too (FX-06) | reliability-e2e table-lock test (73/73); FX-06 code review |
| Idempotent preparation | Preparing twice returns the same application; its draft is written once, not again at submit | api-smoke: "prepare is idempotent"; browser-e2e: "drafted once, not again at submit" |

## 2. Failure injection

All on local stacks built from this code, with test-only keys and mock providers.

| Injected failure | Expected | Observed | Suite |
|---|---|---|---|
| Database stopped | `/api/health` 503 (not 500); critical alert once; recovery without restarting the API; resolved alert | 503; "CRITICAL database" once; "RESOLVED"; healthy again | ops-e2e, reliability-e2e |
| Cloud-browser worker stopped | Critical alert after `ALERT_WORKER_OFFLINE_SECS`, once; resolved when back | Critical at 31 s (threshold 30 s), once; resolved | ops-e2e |
| Worker process hung | Container unhealthy after 2 minutes without a heartbeat | **Not injected.** The compose health check on `/tmp/matrix-worker-heartbeat` exists; a stopped worker is covered above | docker-compose.yml |
| A submission nobody can confirm | Alert naming the run (no student data), once | "CRITICAL unknown submission" with run id only | ops-e2e |
| Browser lost mid-run | Handed back, nothing sent | as expected | reliability-e2e |
| Page broken after Submit | `unknown`, never pressed again | as expected | reliability-e2e |
| Job link whose site no longer exists | Told the site has no address (not a security refusal) | as expected (FX-20) | egress-e2e, browser-e2e |
| Apply button that ignores the first click | Clicked once more, form opens; a working button clicked once | as expected (FX-19) | ats-regression |
| robots.txt error on one fetch | Retried once instead of skipping the source | as expected (FX-11) | Rust unit test |
| API host unreachable / disk full / backup stale / verification failed | Host health check alerts once per problem and resolves | 12/12 | healthcheck-e2e |
| Burst of sign-ups and sign-ins under the 768 MiB cap | No OOM | Before FX-18: OOM-killed (exit 137) after ~40 sign-ups, 8,927 failed requests in the 50-student run; after: 0 errors, ~20 MiB after 80 sign-ups + 130 sign-ins | load tests (`docs/release/evidence/load-50x120s.json` before, `load-50-students.json` after) |
| Groq quota exhausted (real, not injected) | Templates and rules, nothing broken reaches the student | as expected | ai-eval --live |
| Corrupted backup dump | verify-backup fails, records `last-verify-failed`, health check alerts | exit 1, recorded, alerted | verify-backup run, healthcheck-e2e |
| Corrupted S3 copy (23 Dec) | the S3 restore check fails, names the S3 copy, records `last-verify-failed` | first run: **not** recorded (FX-29: the junk read as an empty archive and the check stopped early); after the fix, as expected; a good copy clears it | backup-e2e |
| Half an S3 copy (23 Dec) | the restore fails and is recorded | as expected | backup-e2e |
| A poll between "run done" and "application Submitted" (23 Dec) | never possible | first full run: seen once (FX-28); now one transaction | browser-e2e |
| S3 upload arrives truncated (23 Dec) | the backup fails, no `last-success`, so the health check alerts | "the S3 copy of db-… is 100, not N bytes" | backup-e2e |
| S3 uploads archive missing (23 Dec) | the S3 check fails, naming the object | as expected | backup-e2e |
| AI quota used up (23 Dec) | no retries, AI help paused until the provider's time, students told the wait, `ai_quota` alert | as expected | Rust unit tests (FX-23) |
| Account paused mid-use (23 Dec) | sessions and extension end at once; new work refused; work already in the browser finishes | as expected | ops-e2e §2c |

## 3. Database, backups and recovery

- **Migrations** 1–38 apply from empty on every test stack (each suite starts from a fresh database). Migrations are checksummed by sqlx; `.gitattributes` keeps them LF so checksums match on Windows checkouts. 0035 (company state optional) fixed FX-01, where 0034's `NOT NULL` broke company creation from Apply Anywhere.
- **Backup** (`deploy/backup.sh`): custom-format dump written under a temporary name, read back by the database's own `pg_restore` (must list `_sqlx_migrations`), uploads archive checked, files 600 in a 700 directory, `last-success` recorded, optional S3 copy, 7 days kept locally.
- **Restore into a clean environment** (`deploy/verify-backup.sh`): restores the stored dump into a throwaway Postgres with no network, then checks every migration succeeded, the newest matches the code, the candidate-data tables exist with row counts, and the uploads archive unpacks. Local result: migrations 1..37, 47 tables, rows counted, uploads unpack; a deliberately corrupted dump fails.
- **Pre-deploy restore test** (`deploy/restore-test.sh`): dumps the live database and compares every table's row count and contents with the restored copy.
- **Hardened in this pass:** all three scripts used a fixed `postgres:17-alpine` image to read or restore dumps. They now use the running database's own image (or `PG_IMAGE`), so a restore test runs on the server's version. Not a reproduced failure: a Postgres 18 dump listed and restored with 17 in a test (simple schema). The 19 December check recorded Postgres 18 on the server while the compose file pins 17; which one runs was not verified.
- **The S3 copy (FX-27, 23 December).**
  - `backup.sh` now compares each S3 object's size with the local file, so a truncated upload fails the backup.
  - `verify-backup.sh` restores the newest local dump and then the newest S3 copy, fetched back into a private temporary folder and deleted afterwards. `--from-s3` checks the S3 copy alone.
  - `healthcheck.sh` alerts (`s3verify`) when `BACKUP_BUCKET` is set and no S3 copy has been restore-checked for 8 days.
  - Tested by `scripts/backup-e2e.mjs`, with the AWS CLI replaced by a stand-in that keeps "S3" in a local folder. That proves the scripts, **not the real bucket or its IAM role**.
- **Schedule** (`deploy/install-ops-cron.sh`): backup nightly 02:30 UTC; verify (local, then S3) Sundays 03:30; health check every 5 minutes. Installing again changes nothing; `--remove` takes the entries out.
- **Not yet done on the server:** no backup cron (19 December), and the real S3 bucket and IAM role are unverified. The last restore drill on the server was 19 December (22 files restored). The server has been unreachable since 23 December.

## 4. Monitoring

| Signal | Where | Delivery |
|---|---|---|
| Database down, cloud browser silent, runs stuck, unknown submissions, AI errors, discovery failures | `server/src/alerts.rs` (every 60 s); `ops_alerts` table; `GET /api/admin/alerts` | `ALERT_WEBHOOK_URL` and/or `ALERT_TELEGRAM_CHAT_ID`; each problem once, then its resolution; `POST /api/admin/alerts/test` reports which channels delivered |
| API unreachable, disk, unhealthy containers, backup age, verification | `deploy/healthcheck.sh` (cron, every 5 min; `--dry-run`) | the same channels |
| New beta feedback | `routes/feedback.rs` | alert with kind and id only |
| AI quota used up (`ai_quota`, 23 Dec) | `alerts.rs` from the AI client's pause | warning while paused, naming when it ends |
| The whole server down | **nothing inside MATRIX can report this**: an outside uptime monitor is needed (`deploy/EC2.md`) | not set up. Production went down on or before 23 December unnoticed |
| AI calls | Langfuse (metadata) | dashboard |

Delivery was verified to a local mock webhook (ops-e2e and healthcheck-e2e; counts in `FINAL-ENGINEERING-REPORT.md` §5). **Real-channel delivery is BLOCKED** until you provide a webhook or Telegram chat id.

## 5. Runbook pointers

- Deploy and roll back: `FINAL-DEPLOYMENT-RUNBOOK.md`, `docs/v2/DEPLOYMENT_CHECKLIST.md`.
- Server setup, backups, alerts: `deploy/EC2.md`.
- Alert → action:

| Alert | First action |
|---|---|
| CRITICAL database | `dc ps`, `dc logs db | tail -50`; disk (`df -h`); restart `db` |
| CRITICAL cloud browser offline | `dc ps worker`, `dc logs worker | tail -50`; `dc restart worker` |
| Runs stuck | `GET /api/admin/metrics?days=1`; worker logs; the lease sweep ends them |
| Unknown submission | Contact the student: did the confirmation arrive? They answer in MATRIX; never resubmit for them |
| Backup stale / verification failed | `tail ~/matrix-ops.log`; run `deploy/backup.sh` then `deploy/verify-backup.sh` by hand |
| S3 copy not checked (`s3verify`) | `deploy/verify-backup.sh --from-s3`; if it can't list or download, fix the instance role's S3 permissions |
| AI quota (`ai_quota`) | Nothing urgent; students are told. If daily, move to a paid tier (`FINAL-AI-EVALUATION.md` §4b) |
| Disk over 85% | `docker system prune` (images only), screenshots retention (`POST /api/admin/retention`), old backups |
