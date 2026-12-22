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

Built in this pass (not defects): backup scripts that read and restore with the running database's own Postgres image instead of a fixed `postgres:17-alpine` (hardening: a Postgres 18 dump was shown to list and restore with 17 for a simple schema, so no failure was reproduced), operations alerts (`alerts.rs`, migration 0036), worker heartbeat and health check, container memory caps, backup verification and cron installer, host health check, beta feedback (migration 0037, inbox, alerts), privacy notice, onboarding guide, the isolation, CSP, ops, health-check, AI-eval and load suites.

## 5. Tests and outcomes

Nothing was skipped, no assertion was loosened, and no test expectation was changed to match broken code. Counts are each suite's own pass lines.

### Full run on the final code commit

`bash scripts/test-all.sh` from a clean worktree of `d24fa8a`, 23 December 2026. Later commits change only documents. Every suite runs in its own stack, with no real AI provider, no real SMTP and `CRAWL_ENABLED=false`.

| Suite | Result |
|---|---|
| Rust unit tests | 222 passed, 0 failed |
| Web build and typecheck | Built, no type errors |
| Form filler fixtures | 99 ok, 0 failed, 0 known gaps |
| Host health check (`deploy/healthcheck.sh`) | 12/12 |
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
| Operations alerts end to end | 28/28 |

**1,402 checks, 0 failed.** The run's own isolation check also passed: no stack crawled a real site, and the only readiness checks ran in the reliability stack, all 10 against its own test companies.

The earlier full run on `086cd58` also had 0 failures (1,391 checks). The commits after it added the closed-beta tests (2 Rust, 3 ops) and the Recruitee employer-questions test (6 ATS).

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

### Not tested

- A real submission to any employer.
- The live AI (quota).
- Concurrent cloud-browser runs.
- A hung worker (the heartbeat and health check were tested; a hang was not injected).
- The S3 backup copy.
- Email sending through a real SMTP provider.
- The production server: nothing was deployed.

## 6. Live versus mock

| Kind | Suites | Network | Real employers or providers |
|---|---|---|---|
| Deterministic | everything in `scripts/test-all.sh`: Rust, web build, fill fixtures, health check, egress, ATS regression, API smoke, isolation, CSP, cloud browser, AI drafts, extension, limits, Apply Anywhere, reliability, feature smoke, operations alerts | Worker suites `--network none`; stacks reach only mock AI, SMTP, Telegram and employer servers; `CRAWL_ENABLED=false` | None. The run ends by checking nothing reached a real site |
| AI eval, mock | `scripts/ai-eval.mjs` | local | None |
| Load | `scripts/load-test.mjs` | local | None |
| Live, read-only | `scripts/live-ats-probe.mjs`, markup reads | real job sites | Pages opened; network cut before fill; **0 submitted** |
| AI eval, live | `scripts/ai-eval.mjs --live` | Groq | **BLOCKED** (quota) |

## 7. Where the details are

ATS: `FINAL-ATS-COMPATIBILITY.md` · AI: `FINAL-AI-EVALUATION.md` · Security: `FINAL-SECURITY-AUDIT.md` · Reliability, backups, monitoring: `FINAL-RELIABILITY-REPORT.md` · Performance: `FINAL-PERFORMANCE-REPORT.md` · Gates and blockers: `FINAL-PRODUCTION-READINESS.md` · Deploying: `FINAL-DEPLOYMENT-RUNBOOK.md` · Students: `FINAL-STUDENT-ONBOARDING.md` · Limits: `FINAL-KNOWN-LIMITATIONS.md` · Decision: `MATRIX-FINAL-RELEASE-DECISION.md`.
