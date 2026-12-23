# Final engineering report: MATRIX `final-release`, 23 December 2026

The final engineering pass before a controlled beta with 5–10 students. It builds on the December audit (`docs/audit/2026-12-matrix-audit/`) and the 22 December ATS work (`docs/v2/ATS-COMPATIBILITY-REPORT.md`). The architecture is unchanged: React/TypeScript web app, Rust (axum, sqlx, Postgres) API, Node/Playwright cloud-browser worker, the shared form filler `extension/fill.js`, Docker Compose and Caddy.

## 1. What already worked

Before this pass, on `main` (`cd8a08f`) plus `master-execution`:

- Accounts (password, Google), profiles, resume upload and parsing, the editable resume, data export and deletion.
- Job discovery from company career pages and ATS boards, matching, saved jobs, the companies directory, Apply Anywhere for pasted links.
- The application agent: drafts, **server-side approval**, the cloud browser behind an egress proxy that refuses internal addresses, the browser extension, email applications, submit-once with leases and stale-run recovery, unknown outcomes never retried, evidence-based outcomes.
- Daily limits, audit log, screenshot retention, the nightly readiness check of companies' forms, Telegram job alerts, Langfuse traces.
- Health returning 503 when the database is down, prompt data tags that outside text can't close, run status and steps written together (`master-execution`).

## 2. Branches integrated

- `origin/master-execution` merged into `final-release` (`5e150fb`): atomic run status and steps, 503 health, prompt tag defusing.
- `main` already contained `ats-compat` (PR #2), `apply-anywhere`, `post-merge-audit`, `phase-1-frontend`, `phase-2a-backend` and `telegram-alerts`. Checked: every local and remote branch has 0 commits that `final-release` lacks.
- Uncommitted work found in the working tree on 22 December (companies' states, 100 companies in five more states) was committed as found (`bff4c3f`); a copy is also in `stash@{0}`.

## 3. What changed

| Commit | Layer | Summary |
|---|---|---|
| `bff4c3f` | data | The work found uncommitted: a state for each company, 100 more companies |
| `97f0eaf` | server | CSRF guard, sign out everywhere, operations alerts, beta feedback, label-guard topics, bounded password hashing, migrations 0035–0037 |
| `92adc3f` | worker | French Apply buttons, Jobvite's consent step, late Apply buttons, dead links, heartbeat |
| `8edf0a0` | web app | Privacy notice, beta feedback, sign out of all devices, directory copy |
| `61adace` | operations | CSP, memory caps, worker health check, verified backups, host health check, ops cron |
| `086cd58` | tests | Student isolation, CSRF and CSP, alerts under failure, host checks, AI eval, load test |
| later commits | server, worker, ops, docs | Closed-beta sign-up (FX-22), employer questions named by their question (FX-21), backup scripts using the database's own Postgres version (hardening), these documents |
| beta-hardening pass (23 Dec, after `89e3537`) | server, filler, ops, tests, docs | Listed below |

### Files changed in the beta-hardening pass

| Area | Files | Why |
|---|---|---|
| AI quota (FX-23) | `server/src/llm.rs`, `alerts.rs`, `routes/assistant.rs`, `routes/tailor.rs` | Quota pause, the student's message, the `ai_quota` alert |
| Account pausing (FX-24) | `server/migrations/0038_account_suspension.sql`, `auth.rs`, `routes/{admin,auth,google,extension,worker,mod}.rs`, `telegram/mod.rs`, `src/pages/Login.tsx` | Admin list, pause and resume; every sign-in path refuses a paused account; the worker doesn't claim its runs |
| Yes/no questions (FX-25) | `extension/fill.js`, `server/src/routes/extension.rs`, `scripts/fixtures/forms/yes-no-questions.html`, `scripts/fill-fixtures.mjs` | Filler rules and the AI label guard |
| Telegram closed beta (FX-26) | `server/src/config.rs`, `telegram/onboarding.rs`, `telegram/mod.rs` | `closed_beta()`; Telegram connects existing accounts only |
| Backups (FX-27, FX-29) | `deploy/backup.sh`, `verify-backup.sh`, `healthcheck.sh`, `install-ops-cron.sh` (comment) | S3 size check, S3 restore check, `s3verify` health check; a damaged dump that reads as empty, and any early stop, recorded as a failure |
| Run and application status (FX-28) | `server/src/routes/applications.rs` (`record_status_in`), `worker.rs`, `agent.rs` | The application's status commits in the same transaction as the run that changed it |
| DataDome page (FX-30) | `worker/readiness.mjs`, `scripts/ats-regression.mjs`, `scripts/fixtures/ats/bot-block-nojs.html` | The "enable JS" page is a bot check |
| Tests | `scripts/backup-e2e.mjs` (new), `ops-e2e.mjs`, `healthcheck-e2e.mjs`, `test-all.sh`, `docker-compose.yml` | Backup suite with an S3 stand-in; Telegram and pausing checks; the API's host port set by `TEST_API_PORT` (the suite used to fail when a developer stack held 8080) |

Migration: **0038** only. It adds two nullable columns to `users`, takes no lock beyond a catalog update, and is applied in the API's migration transaction.

## 4. Defect register

Severity: P0 blocks use; P1 serious, must fix before students; P2 visible or risky; P3 minor. Every fix has a regression test unless marked.

| ID | Subsystem | Defect | Severity | Root cause | Fix | Regression test | Status |
|---|---|---|---|---|---|---|---|
| FX-01 | Database / Apply Anywhere | Creating a company from a pasted link returned 500; e2e setup failed | P0 | Migration 0034 made `companies.state` NOT NULL; paths that create companies don't set it | 0035 makes it optional; `Company.state: Option` | apply-anywhere-e2e, api-smoke | Fixed |
| FX-02 | Discovery | Directory companies had no discovery source rows | P2 | Seed added companies without sources | 100 manual source rows | api-smoke "discovery sources listed" | Fixed |
| FX-03 | Security | Cookie writes accepted from any origin | P2 | No origin check beyond SameSite=Lax | `csrf.rs` | 4 unit tests; api-smoke | Fixed |
| FX-04 | Security | No script CSP | P2 | Caddy sent only `frame-ancestors` | Full CSP | csp-e2e 37 | Fixed |
| FX-05 | Security | No session revocation | P2 | Feature missing | `/auth/logout-all`, Settings | api-smoke | Fixed |
| FX-06 | Agent | `browser_self` changed status and wrote its step separately | P3 | Two statements | One transaction | code review (same pattern as `master-execution`'s tested fix) | Fixed |
| FX-07 | ATS SmartRecruiters | French "Postuler" not found: "no form" | P2 | English-only Apply words | Six languages | ats-regression; live 3/3 | Fixed, live-verified |
| FX-08 | ATS Jobvite | Consent step before the form reported "no form" | P2 | Not recognised; the live step has no Continue until a choice | `consentGate`: consent heading + residence choice, or country/consent + Continue; stops `consent_gate` | ats-regression (2 fixtures, 1 from live markup); mutation check | Fixed, live-verified 3/3 |
| FX-09 | ATS Recruitee | Apply click timed out under a banner | P3 | Playwright's clean click waits forever | The button's own click after the timeout | ats-regression | Fixed |
| FX-10 | Worker | "We sent a code" page read as an error (MX-28) | P2 | Not classified | `needs_code` | ats-regression | Fixed |
| FX-11 | Discovery | One robots.txt error skipped a source for the crawl (MX-23) | P2 | No retry | Retry once | Rust unit test | Fixed |
| FX-12 | Web | A company without a state shown in Gujarat | P3 | Hard-coded default | City and state it has | build | Fixed |
| FX-13 | Web | Footer and directory said Gujarat (and Karnataka) only | P3 | Stale copy | Six states | build | Fixed |
| FX-14 | Server | Dead code (`memory::get`, never called) | P3 | Left over | Removed | Rust build and tests | Fixed |
| FX-15 | Security / API | Cover-letter DELETE for another student's application answered `{removed:true}` (nothing removed) | P3 | No ownership check before the scoped delete | 404 | isolation-e2e | Fixed |
| FX-16 | Operations | `healthcheck.sh --dry-run` wrote state; Git Bash disk parse; curl noise in the status | P3 | Script bugs found by its own e2e | Fixed | healthcheck-e2e 12/12 | Fixed |
| FX-17 | AI | Label guard let "Previous employer" → current company and "GitHub username" → full name through, among others | P2 | Topic words for few keys | Topic words for 15 more keys, rejections | unit test; ai-eval mock 18/19 → 19/19 | Fixed |
| FX-18 | Server | ~19 MiB kept per password hash; ~40 sign-ups OOM-killed the API at 768 MiB | P1 | glibc arenas keep Argon2's freed blocks; unbounded concurrent hashing | Semaphore (4); `MALLOC_MMAP_THRESHOLD_`, `MALLOC_ARENA_MAX` | burst and load tests | Fixed |
| FX-19 | ATS Recruitee | Apply clicked before the page's script listened: "no form" (1 of the 3 live probes of open postings) | P2 | Click lands before hydration | Click once more only if nothing opened, moved or appeared | ats-regression (late and working buttons); mutation check | Fixed, live 2/2 |
| FX-20 | Worker | A dead job link reported as a security refusal | P3 | Guard returned only true/false | Guard says why; student told the site has no address | egress-e2e 4, browser-e2e 1 | Fixed |
| FX-21 | Worker readiness | The page's own reading named required radio/checkbox questions by their first option ("Yes", "None", a city). The student's normal message already used the filler's names; this reading is used when the filler reports nothing missing, by the nightly check and by the probe | P3 | Readiness used the option's label | Legend or group label, only from a box holding that one question | ats-regression (fixture from live markup); mutation check reproduces the live list | Fixed |
| FX-22 | Security / beta | Anyone with the address could sign up to a closed beta | P2 | No restriction | `SIGNUP_ALLOWED_EMAILS` (password and Google) | unit tests; ops-e2e 4 | Fixed |
| FX-23 | AI | With the quota used up, each AI call waited up to 8 s and asked again. Students read "busy, try again in a minute" when the wait was hours, and the operator wasn't told | P2 | A 429 was treated as a busy minute. Groq's free tier answers `retry-after: 864` once its 100 daily requests are used | A 429 asking for more than 8 s pauses AI help until then (at most 24 h): no retry, no provider call while paused. Students are told the real wait; `ai_quota` alert while paused | unit tests (a mock 429 with `retry-after: 864`: one request, no retry, the next call fails fast with the student's message), alert unit test | Fixed |
| FX-24 | Security / beta | An account could only be deleted, not paused (abuse, a lost phone, a dispute) | P2 | Feature missing | Migration 0038; admin `users`, `suspend`, `resume`. Pausing ends sessions, extension tokens and the Telegram link in one transaction. Sign-in by password (only after the right password), Google and Telegram is refused; the worker doesn't start the account's queued runs. A browser task already running finishes | ops-e2e §2c (17 checks). The worker rule is by code review only | Fixed |
| FX-25 | Form filler / AI guard | "Are you subject to any employment agreements with your current employer?" got the student's company, and "Will you require sponsorship… to remain in your current location?" got their city. Both then counted as answered, so readiness didn't list them (live, GitLab's Greenhouse form, 2 of 9 probes) | P1 | Rules matched a topic word anywhere in the question | A question starting like a yes/no question takes only a yes/no key (work authorization, relocation), in `fill.js` and in the label guard `agrees()` | fixture `yes-no-questions.html` (7 checks; 5 fail without the fix); unit asserts; live re-probe: both questions now in `requiredLeft` | Fixed, live-verified |
| FX-26 | Security / beta | Telegram's "Share my phone number" created an account for anyone, bypassing `SIGNUP_ALLOWED_EMAILS` | P1 | Telegram onboarding didn't know about the closed beta | In a closed beta Telegram only connects accounts made on the website (or made on Telegram before); the welcome says so | ops-e2e §2b (4 checks) | Fixed |
| FX-28 | Agent / data consistency | A finished application could be seen, or left after a crash, with its run "done" but the application not yet "Submitted": the run committed first and the status was written afterwards in its own transaction. Pre-existing; the full suite caught it once (browser-e2e 90/91, "application Submitted") | P2 | Two transactions in the worker's "submitted" report, the MATRIX-sent email and the student's "I sent it" | `record_status_in` writes the status inside the run's transaction, application row first (the same lock order as deleting an application). Paths: worker submitted, email sent, student confirmed | browser-e2e "application Submitted" and "email application Submitted". These checks depend on timing: the fix makes the gap impossible rather than unlikely | Fixed |
| FX-29 | Backups | A damaged dump that `pg_restore` reads as an empty archive "restored" without an error; the next query then stopped `verify-backup.sh` under `set -e` before it recorded `last-verify-failed`, so the health check would only notice when `last-verified` aged out (8 days). Pre-existing; found by the new backup-e2e | P2 | No check that the archive holds MATRIX's tables; failures outside `fail()` not recorded | The dump must list `_sqlx_migrations` before restoring (as `backup.sh` checks when writing); any early stop is recorded as a failed verification, naming the backup | backup-e2e: a junk-filled copy and a half copy both fail and are recorded | Fixed |
| FX-30 | Worker / ATS | DataDome's page when its challenge doesn't draw ("Please enable JS and disable any ad blocker") reported as "no application form found" (live, SmartRecruiters) | P3 | The bot-check phrases lacked it | Added to `botBlock()`: stops as `bot_blocked`, handed over | ats-regression 2 checks (fixture of the live page; fail without the fix) | Fixed |
| FX-27 | Backups | The S3 copy was never read back, and an upload that arrived truncated counted as a success | P2 | `backup.sh` trusted `aws s3 cp`'s exit status; `verify-backup.sh` read only the local file | Size of each S3 object compared with the local file; `verify-backup.sh` restores the newest S3 copy too (`--from-s3` alone); `healthcheck.sh` alerts when the S3 copy hasn't been checked for 8 days | backup-e2e (21 checks; S3 played by a stand-in), healthcheck-e2e 15/15 | Fixed |

Built in this pass (not defects): backup scripts that read and restore with the running database's own Postgres image instead of a fixed `postgres:17-alpine` (hardening: a Postgres 18 dump was shown to list and restore with 17 for a simple schema, so no failure was reproduced), operations alerts (`alerts.rs`, migration 0036), worker heartbeat and health check, container memory caps, backup verification and cron installer, host health check, beta feedback (migration 0037, inbox, alerts), privacy notice, onboarding guide, the isolation, CSP, ops, health-check, AI-eval and load suites.

## 5. Tests and outcomes

Nothing was skipped and no assertion was loosened to let broken code pass. Counts are each suite's own pass lines.

Two expectations written in this pass were wrong and were corrected:
- ops-e2e expected 401 from `/api/auth/me` for an ended session. That route answers 200 `{"user": null}` to anyone signed out, so the check now requires `user: null` and a 401 from `/api/me/profile`.
- backup-e2e's corrupted-copy check expected one error message. The FX-29 fix catches that copy earlier, with a different message, so the check now looks for that message. A half-length copy was added to keep the `pg_restore` error path tested.

### Beta-hardening pass: full runs (23 December 2026)

`TEST_API_PORT=18080 bash scripts/test-all.sh` (run from a copy, with `MATRIX_ROOT` set), beside the developer stack. Every suite runs in its own stack, with no real AI provider, no real SMTP and `CRAWL_ENABLED=false`.

1. **Before FX-28 and FX-29 (3 of 18 suites failed).**
   - Cloud browser 90/91: the "application Submitted" race, which became FX-28.
   - Operations 48/49: the wrong `/auth/me` expectation.
   - Backups: a corrupted S3 copy wasn't recorded, which became FX-29.
2. **Interrupted.** The PC restarted at 15:54 UTC while the API image was building, and Docker went down with it. No result.
3. **Final run, on the code of `50158d0`: 16 of 18 suites passed.**
   - Operations printed 49/49, then never exited: its mock Telegram server kept the API's long-poll connection open. The process was stopped, so the runner recorded a failure. Harness fix: close every connection and exit with the result.
   - Backups failed every restore. An editing slip in `verify-backup.sh` had turned the container name `…-$$` into `…-$`, which Docker refuses. The FX-29 safety net recorded each one as a failed verification.
   - Both fixes are in `3c7370e`. Neither file is used by any other suite.
   - Operations and backups were then rerun on a fresh operations stack, set up exactly as `test-all.sh` sets it up: **49/49, exit 0** and **21/21**.

| Suite | Result (final code) |
|---|---|
| Rust unit tests | 225 passed, 0 failed |
| Web build and typecheck | Built, no type errors |
| Form filler fixtures | 107 ok, 0 failed, 0 known gaps |
| Host health check (`deploy/healthcheck.sh`) | 15/15 |
| Browser egress security | 118 passed, 0 failed |
| ATS regression (vendor mocks) | 227 passed, 0 failed |
| API smoke | 119/119 |
| Student isolation | 65/65 |
| Web headers and CSP (built app, Chromium) | 37/37 |
| Cloud browser end to end | 91/91 |
| AI email drafts end to end | 35/35 |
| Extension end to end | 45/45 |
| Limits end to end | 20/20 |
| Apply Anywhere end to end | 78 passed, 0 failed |
| Reliability end to end | 75/75 |
| Feature smoke | 131 passed, 0 failed |
| Operations alerts end to end (now with Telegram closed beta and pausing) | 49/49 (rerun after `3c7370e`, exit 0) |
| Backups: dump, S3 copy, restore checks (new) | 21/21 (rerun after `3c7370e`) |

**1,458 checks, 0 failed, on the final code.** The run's own isolation check also passed: no stack crawled a real site, and no stack ran a readiness check on a real form. The S3 copy in backup-e2e is a stand-in for the AWS CLI; the real bucket is untested (§ Not tested).

### First pass: full run on `d24fa8a`

`bash scripts/test-all.sh` from a clean worktree of `d24fa8a`, earlier on 23 December 2026: 17 suites, **1,402 checks, 0 failed** (Rust 222, fixtures 99, health check 12/12, ops 28/28, the rest as above). The earlier run on `086cd58` also had 0 failures (1,391 checks).

### Checks outside the full run

| Check | Result |
|---|---|
| Fixes reverted one at a time (FX-08, FX-19, FX-21) | Each new test fails without its fix and passes with it. Reverting FX-08 reproduces the live "no application form found"; reverting FX-21 reproduces the live list "Yes", "None" and two city names |
| Backup scripts on a stack holding data (268 users, 205 companies, 44 jobs) | `backup.sh` OK; `verify-backup.sh` restored the dump with `postgres:17-alpine`: migrations 1–37, 47 tables; `restore-test.sh` passed (contents equal, 37 of 37 migrations) |
| Postgres 18 dump read by Postgres 17 (throwaway containers) | Listed and restored. So the backup-script change is hardening, not a fix |
| AI eval, mock (`scripts/ai-eval.mjs`) | 19/19 after FX-17 (18/19 before). The mock model lies on purpose; the guards must catch it |
| AI eval, live (Groq `openai/gpt-oss-120b`) | **BLOCKED.** The free tier's 100 requests a day were used up (0 of 100 left on 23 December). No live result is claimed |
| Load (`scripts/load-test.mjs`) | 50 students: 14,913 requests, 0 errors, p95 12 ms, API under 80 MiB. A 150-student stress run: 0 errors, CPU saturated, p95 869 ms. Found FX-18 (out of memory during sign-ups), fixed |
| Live, read-only ATS probes | 27 probes in 5 runs on 22 December (UTC); network cut before any fill; **0 submitted**. Wrong results found: Jobvite's consent step missed (3 probes) and Recruitee's late Apply (1 probe), both fixed and re-probed correct (3/3, 2/2); a dead link's misleading message (FX-20). FX-21 re-probed 2/2 |
| Live, read-only ATS probes, 23 December (this pass) | `gla`: 3 Greenhouse, 3 Lever, 3 Ashby; 9/9 reached and recognised; 0 submitted. Found FX-25 on 2 GitLab forms. `gla2`: the same nine after FX-25; both GitLab yes/no questions now required and left for the student (6 → 8 and 3 → 5). `oth`: 13 postings on Workable, Keka, Teamtailor, Breezy, JazzHR, Recruitee, SmartRecruiters and Jobvite; 0 submitted; 10 right, 1 unknown (a Teamtailor page timed out), 2 wrong: Keka ×2 "no form" (undiagnosed; 4/4 on 22 Dec) and SmartRecruiters' DataDome page called "no form" (FX-30) |
| After FX-30 (`bc9c632`, which changes only a bot-check phrase in `worker/readiness.mjs`) | ATS regression rerun: **229 passed, 0 failed** (227 plus the 2 new checks). Without the rule, the 2 new checks fail with the live `no_form`. The rest of the full run predates FX-30 |
| FX-25 fixture with the fix taken out | 5 of its 7 checks fail; with the fix, 7/7 |
| AI eval, live, this pass | **BLOCKED.** One-request quota checks with the configured key at 04:00, 14:48 and 15:00 UTC: 429, `retry-after: 864`, 0 of 100 left, a full 24 h until reset. The quota stayed at 0 through 7 hours when this machine was asleep, so something else is spending the key |
| Production, this pass | Read-only checks at 04:00 and 15:02 UTC: HTTPS, HTTP and SSH to 54.252.179.150 time out, from this machine and from an outside fetcher. AWS credentials on this machine are invalid. Nothing was changed on any server |

### Not tested

- A real submission to any employer.
- The live AI (quota).
- Concurrent cloud-browser runs.
- A hung worker (the heartbeat and health check were tested; a hang was not injected).
- The real S3 bucket and its IAM role (the S3 path is tested with a stand-in, backup-e2e).
- Email sending through a real SMTP provider.
- The production server: nothing was deployed, and it has been unreachable since 23 December.
- The worker refusing a paused account's queued runs (code review only).
- A real alert channel.
- FX-28 deterministically: the e2e checks that caught it depend on timing. The fix removes the gap by construction (one transaction), which code review confirms.
- The FX-29 safety net for an early stop was exercised once, by accident: the container-name slip, each stop recorded as a failure. There is no deliberate test of it.

## 6. Live versus mock

| Kind | Suites | Network | Real employers or providers |
|---|---|---|---|
| Deterministic | everything in `scripts/test-all.sh`: Rust, web build, fill fixtures, health check, egress, ATS regression, API smoke, isolation, CSP, cloud browser, AI drafts, extension, limits, Apply Anywhere, reliability, feature smoke, operations alerts, backups (S3 stand-in) | Worker suites `--network none`; stacks reach only mock AI, SMTP, Telegram and employer servers; `CRAWL_ENABLED=false` | None. The run ends by checking nothing reached a real site |
| AI eval, mock | `scripts/ai-eval.mjs` | local | None |
| Load | `scripts/load-test.mjs` | local | None |
| Live, read-only | `scripts/live-ats-probe.mjs`, markup reads | real job sites | Pages opened; network cut before fill; **0 submitted** |
| AI eval, live | `scripts/ai-eval.mjs --live` | Groq | **BLOCKED** (quota: 0 of 100 at 15:00 UTC on 23 December, spent by something other than this machine) |
| Production checks | read-only `curl` and TCP connects to matrix.ayushships.in | the internet | 04:00 and 15:02 UTC, 23 December: HTTPS, HTTP and SSH time out |

## 7. Where the details are

ATS: `FINAL-ATS-COMPATIBILITY.md` · AI: `FINAL-AI-EVALUATION.md` · Security: `FINAL-SECURITY-AUDIT.md` · Reliability, backups, monitoring: `FINAL-RELIABILITY-REPORT.md` · Performance: `FINAL-PERFORMANCE-REPORT.md` · Gates and blockers: `FINAL-PRODUCTION-READINESS.md` · Deploying: `FINAL-DEPLOYMENT-RUNBOOK.md` · Students: `FINAL-STUDENT-ONBOARDING.md` · Limits: `FINAL-KNOWN-LIMITATIONS.md` · Decision: `MATRIX-FINAL-RELEASE-DECISION.md`.
