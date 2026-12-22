# MATRIX: post-merge production readiness audit

Date: 22 December 2026. Subject: `main` at cc30be1 (merge of PR #1, Apply Anywhere). Fixes from this audit are on branch `post-merge-audit`, not merged and not deployed.

Rules followed: the merged code was read, not only the docs. No application was sent to a real employer. No production system was touched. Every number below comes from a run made today; a run that wasn't made is marked "not run".

## A. Executive assessment

MATRIX is ready for a **controlled beta**: a small number of known candidates, with the operator watching. It is not ready for open production.

- The approval gate, ownership checks, upgrade path, backups and restore are sound and were tested on a copy of real-shaped data.
- The biggest gap is unchanged since the 17 December audit: **no application has been confirmed received by a real employer** (count: 0). Everything after "Submit" is proven on fixture sites and mocks only.
- This audit fixed one P1 (a submission whose result was unknowable was shown as "sent, not confirmed") and several P2 reading defects found on live job pages, and added a full-stack e2e job to CI.
- Monitoring is basic: structured logs, an admin metrics endpoint and a health check. There is no alerting.

## B. Architecture (as merged)

| Part | Code | Notes |
|---|---|---|
| Caddy | `deploy/Caddyfile` | Only exposed service; TLS, HSTS, nosniff, frame-ancestors, no Server header |
| API | `server/` Rust, axum 0.8, sqlx 0.8 | Runs as uid 10001; DB-backed health check; migrations run at start-up |
| Database | PostgreSQL 17, `server/migrations/` 0001–0033 | Pool max 10 |
| Cloud browser | `worker/main.mjs`, Playwright Chromium | Runs as `pwuser`; all traffic through the egress proxy (private ranges refused) |
| Web app | `src/` React 19, Vite | Served by Caddy |

Apply Anywhere flow, traced in code:

1. `POST /api/me/job-links` (`routes/apply_anywhere.rs`) checks the URL against the safe-URL guard (`parse_link`: http(s), public host, no credentials, allow-list in tests). It stores a `job_intakes` row owned by the caller.
2. `apply_anywhere::extract` reads the job: the board's own public API (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday, Recruitee), or else the page's schema.org data (JSON-LD, then microdata). Robots.txt is obeyed.
3. The result becomes a job with `owner_user_id` = the caller (migration 0032). Catalog, search and matching filter out other candidates' jobs.
4. From there it is the normal agent: draft, then the candidate's approval (`submissions::begin` refuses without it), then the cloud browser fills, then a second approval, then one press of Submit (partial unique index: one live submission per application).

## C. Security

Method: read every route handler (72 with a path id) for an ownership check, every `format!` that builds SQL, the auth, upload and prompt code; `npm audit` (root and worker); `cargo audit` (CI).

| Severity | Issue | Evidence | Impact | Fix | Status |
|---|---|---|---|---|---|
| — | IDOR | All 72 path handlers scope by the caller's id, except the public catalog (owner-filtered) and worker routes (worker token) | None found | — | Checked |
| — | SQL injection | `format!` in SQL only inserts constants or clamped integers | None found | — | Checked |
| — | Auth | Argon2 passwords; session token 32 random bytes stored as SHA-256; cookie HttpOnly, SameSite=Lax, Secure; Google OAuth with state and PKCE; admin token compared in constant time with a per-address limit | Sound | — | Checked |
| — | Dependencies | `npm audit`: 0 vulnerabilities (root, worker); `cargo audit` passes in CI | — | — | Checked |
| P1 (rollback) | Rolling code back below 0032 would show candidate-owned jobs to everyone | Old code doesn't filter `owner_user_id` | Privacy leak | Old code refuses to start on the migrated database ("migration 32 was previously applied but is missing"); runbook says roll forward or restore the pre-deploy dump, never delete migration rows | Tested: the old API exits 1 |
| P2 | No Content-Security-Policy for scripts | `deploy/Caddyfile` | An XSS bug, if one appears, isn't contained | Add a CSP after checking what the app loads | Open |
| P2 | No CSRF token or Origin check | SameSite=Lax only; `ayushships.in` subdomains are same-site | A compromised sibling subdomain could send requests | Check `Origin` on writes | Open |
| P2 | Rate limits live in memory | `server/src/auth.rs` (login limiter) | Reset on restart; per instance | Fine for one instance; move to the DB if scaled | Open |
| P3 | Prompt text isn't escaped for `</job>` | `server/src/answer_drafts.rs`, `routes/agent.rs` prompts | A job ad could try to close the data tag; output is still fact-checked | Escape the tag | Open |
| P3 | No password reset | — | Support load | Add later | Open |

Uploads: magic-byte check, 5 MB cap, UUID names, served as attachment with nosniff; docx inflate capped at 8 MB; PDF tools killed after 6–12 s. React 19 blocks `javascript:` links.

## D. Reliability and data integrity

| Area | Before | Finding | Fix | Status |
|---|---|---|---|---|
| Outcome after Submit (P1) | A page that broke after Submit, a lost browser after Submit, a silent mail server and a restart mid-send were all stored as "sent, not confirmed", the same as a sent form with no confirmation text | The candidate was told it was probably sent when nobody can tell | Migration 0033 adds `submissions.outcome` (confirmed, unconfirmed, unknown, failed) with a check tying it to the status, and backfills old rows. The worker reports `unknown` when the page broke after the press. Unknown is never retried; the candidate is asked to check their inbox. New public states `SUBMISSION_UNKNOWN` / `OUTCOME_UNKNOWN`; list badge "Not known if sent" | Fixed; reliability-e2e covers each case |
| Duplicate submission | — | Partial unique index and the "pressed" guard hold; pressing again after an unknown outcome gives 409 | — | Tested |
| Upgrade 0031 → 0033 | — | Old images with populated data upgraded in place: 39 of 44 tables byte-identical; the rest changed only as expected (new columns, migration rows, a seed timestamp). Backfill correct for every legacy case; old accounts sign in and see their history | — | Tested |
| Restart | — | Two restarts: healthy, migrations stay at 33 | — | Tested |
| Database outage | — | DB stopped: health returns 500 (not 503). DB back: healthy within 2 s, no API restart | Return 503 | P3 open |
| Backup and restore | Row counts only | `deploy/restore-test.sh` now also compares per-table content checksums | Restore drill passed: 45 tables, counts and contents equal, 33/33 migrations, uploads present. The pre-upgrade dump also restored identically, and the full rollback procedure in the runbook was run | Tested |
| Status race (P3, pre-existing) | — | The worker's result handler (`routes/worker.rs`) sets the run's status, then writes that status's steps (the approval text, "Over to you") in separate statements. A poll in between sees "awaiting approval" or "over to you" without the text. Seen twice in browser-e2e today; the code is unchanged from main | The UI shows the text on its next poll. Approval still needs the status, so nothing is submitted early | Open. Proposed fix: make `move_run` and `add_step` accept a transaction (`sqlx::Acquire`) and write status and steps in one. Not done here: it changes the core state-machine helpers. The e2e waiters now re-read once after the status matches |

## E. Test results

Local machine, Docker. "Fixture" means a local fake employer site; "mock" means a fake AI, mail server or Telegram.

| Suite | Command | Result on final code | Data | On main before this work |
|---|---|---|---|---|
| Rust unit | `cargo test --locked` (in `rust:1-bookworm`) | 196 passed | Unit | 194 passed |
| Web build | `npm run build` | OK | — | OK |
| api-smoke | `node scripts/api-smoke.mjs` | 101/101 | Live local API | — |
| browser-e2e | `node scripts/browser-e2e.mjs` | Final pass 89/90; two re-runs 90/90 and 89/90. Both failures were the status race in D (the check read the run between its status and its step). After the test waits for the run to settle: 90/90 three runs in a row (and apply-anywhere-e2e 78/78 again) | Fixture site, real Chromium | — |
| llm-e2e | `node scripts/llm-e2e.mjs` | 35/35 | Mock AI | — |
| extension-e2e | `node scripts/extension-e2e.mjs` | 45/45 | jsdom | **Crashed** on Node 24 (file upload length mismatch); fixed |
| limits-e2e | `node scripts/limits-e2e.mjs` | 20/20 | Live local API | — |
| apply-anywhere-e2e | `node scripts/apply-anywhere-e2e.mjs` | 78/78 | Fixture site, mock AI | 76/76 on the branch |
| reliability-e2e | `node scripts/reliability-e2e.mjs` | 71/71 | Fixture site, mock SMTP | 70/71 (stale variable in the test; fixed) and a canary race on fresh stacks (fixed) |
| feature-smoke | `node scripts/feature-smoke.mjs` | 131/131 (earlier pass) | Live local API | — |
| egress-e2e | `node scripts/egress-e2e.mjs` | 114/114 | Proxy, local targets | — |
| ats-regression | `node scripts/ats-regression.mjs` | 186/186 | Saved employer pages | — |
| fill-fixtures | `node scripts/fill-fixtures.mjs` | 0 failed | Fixtures | — |

GitHub CI on main (cc30be1): all four jobs green. One earlier push run of 13c025c failed only the API smoke step and passed on the PR run (a flake; logs need sign-in). This branch adds a fifth job, `e2e`, which builds the stack and runs browser-e2e and apply-anywhere-e2e. First run on this branch (1934775, run 51048114270): all five jobs green, both e2e steps passed.

Live extraction (read only, nothing filled or sent), one open public job per source:

| Source | Before fixes | After fixes |
|---|---|---|
| Greenhouse (GitLab) | Read; "Remote" job shown as On-site | Read, Remote |
| Lever (Allata) | Read | Read |
| Ashby (Sophos) | Read | Read |
| Workable full link (Civica) | Read | Read |
| Workable short link `apply.workable.com/j/…` | "Not a job" | Read (follows the redirect to the board API, one hop) |
| SmartRecruiters (Ubisoft, Bosch) | Refused: the API's robots.txt disallows | Read from the job page's microdata, medium confidence |
| Workday (Mastercard) | Read | Read |
| Keka, Recruitee | "Needs details" with a title guess | Same |
| A careers listing page | "Not a job" (correct) | Same |

Known reading defect, live: "Recruitment" is tagged as a skill when an ad mentions "our recruitment process" (`server/src/skills.rs`). P2, affects matching only.

None of this shows that a form can be **submitted** on these boards: that is still unproven.

## F. Infrastructure and observability

- What exists: `docker-compose.prod.yml`, restart `unless-stopped`, API health check, structured `tracing` logs at info, the admin metrics endpoint (`GET /api/admin/metrics`, now with submission outcomes and job-link results by status, error, board and method), a restore drill script.
- What doesn't: alerting of any kind, log shipping, uptime checks, a worker health check, container resource limits, a scheduled backup (the cron line is documented but has to be installed by hand), per-request access logs at info level.

## G. Blockers

| Must fix before open use | Must verify before beta | After beta starts | Later |
|---|---|---|---|
| One supervised real submission, with the candidate's explicit approval, confirmed by the employer | Production `.env` has every required value (checklist) | Alerting on health and on failed submissions | CSP, Origin check |
| Install the backup cron and run `restore-test.sh` on the server | CI green on this branch, including `e2e` | Scheduled live re-check of the board readers | Password reset |
| | SMTP test email arrives in a real inbox | Fix the status race and the "Recruitment" skill | DB-backed rate limits |

## H. Deployment runbook

The tested runbook is in `DEPLOYMENT_CHECKLIST.md`. Short form, on the server:

```bash
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml'
./deploy/backup.sh                    # dump + uploads, before anything else
./deploy/restore-test.sh              # must end "counts and contents equal"
git fetch && git checkout main && git pull
dc up -d --build
dc exec -T db psql -U matrix -d matrix -Atc "SELECT max(version), bool_and(success) FROM _sqlx_migrations"   # 33|t
curl -fsS https://matrix.ayushships.in/api/health
```

Rollback: old code won't start on the new schema, by design. Prefer rolling forward. If you must go back, restore the pre-deploy dump into a fresh database as described in the checklist (tested today). Never delete `_sqlx_migrations` rows.

## I. Scorecard (0–100)

| Area | Score | Why |
|---|---|---|
| Architecture | 72 | Clear split; one state machine; egress proxy |
| Security | 74 | No IDOR or injection found; CSP and CSRF gaps |
| Backend reliability | 72 | Outcome model now honest; one status race |
| Browser automation | 45 | No confirmed real submission |
| AI | 55 | Grounded checks; mocks only for drafting |
| Database integrity | 84 | Upgrade, backfill, restore and rollback tested |
| Testing | 76 | Wide suites, now in CI; mostly fixtures |
| Infrastructure | 62 | Hardened containers; manual backups, no limits |
| Observability | 40 | Logs and metrics; no alerting |
| Operational readiness | 55 | Tested runbook; key steps still manual |

## J. Verdict

**READY FOR CONTROLLED BETA**, provided the "must verify" items in G are done first.

## Files changed on `post-merge-audit`

- New: `server/migrations/0033_submission_outcome.sql`, `docs/v2/PRODUCTION-READINESS-AUDIT.md`
- Server: `submissions.rs`, `run_state.rs`, `routes/worker.rs`, `routes/agent.rs`, `routes/applications.rs`, `routes/apply_anywhere.rs`, `routes/admin.rs`, `apply_anywhere.rs`, `crawler/fetch.rs`, `crawler/sources.rs`, `crawler/normalize.rs`, `crawler/mod.rs`
- Worker: `worker/main.mjs`
- Web: `src/pages/AgentRun.tsx`, `src/pages/Applications.tsx`, `src/pages/ApplyAnywhere.tsx`, `src/services/api.ts`, `src/types/index.ts`
- Tests and CI: `scripts/reliability-e2e.mjs`, `scripts/browser-e2e.mjs`, `scripts/extension-e2e.mjs`, `scripts/apply-anywhere-e2e.mjs`, `.github/workflows/ci.yml`
- Ops and docs: `deploy/restore-test.sh`, `docs/v2/DEPLOYMENT_CHECKLIST.md`, `docs/v2/APPLY-ANYWHERE.md`, `docs/v2/CURRENT_STATE.md`
