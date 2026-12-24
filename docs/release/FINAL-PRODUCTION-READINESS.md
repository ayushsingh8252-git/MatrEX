# Final production readiness: MATRIX `final-release`, 23 December 2026

Two different things are assessed here: the **code** on `final-release`, and the **system running** at matrix.ayushships.in. They are not the same today, because nothing from this release is deployed. Since 23 December the server doesn't answer at all.

The beta-hardening pass on 23 December updated this page: FX-23 to FX-27, the production outage, and the Groq key.

## 1. Acceptance gates (from the brief, section 19)

| Gate | Status | Evidence / what's missing |
|---|---|---|
| All actionable P0 defects fixed | **Met** | FX-01 (Apply Anywhere 500 after migration 0034) fixed by 0035; e2e suites pass |
| All actionable P1 defects fixed or blocked externally | **Met** | FX-18 (OOM under sign-in bursts), FX-25 (yes/no questions answered with facts, found live) and FX-26 (Telegram bypassed the closed beta) fixed. P1 items left are external: live AI eval (quota), real submissions (approval), deployment (authorization and access) |
| Existing functionality preserved | **Met** | Full suite on the final commit (`FINAL-ENGINEERING-REPORT.md` §5); no test removed or loosened |
| Relevant automated tests pass | **Met** | 18 suites, 1,458 checks, 0 failed on the final code. The operations and backup suites were rerun after their script fix (`FINAL-ENGINEERING-REPORT.md` §5) |
| No known critical security vulnerability | **Met in code; not in production** | `FINAL-SECURITY-AUDIT.md`. Production lacks CSRF, CSP, the closed beta (web and Telegram) and account pausing until deployed. Open: the Groq key is being spent by an unknown consumer |
| Student account isolation verified | **Met** | isolation-e2e 65/65 |
| Approval enforced server-side | **Met** | reliability-e2e, browser-e2e |
| Duplicate submission protection verified | **Met** | reliability-e2e "three at once: one may press Submit", "isn't submitted a second time" |
| Ambiguous submissions handled safely | **Met** | reliability-e2e: unknown outcome never pressed again; no automatic retry |
| AI candidate factuality validated | **Partially met** | Guards validated against a lying model (19/19). Real-model evaluation **BLOCKED** (Groq quota) |
| Resume handling tested | **Met** | api-smoke (upload, download, delete, content check), extension-e2e (served to the extension), ATS regression (uploads, refused types and sizes) |
| ATS compatibility accurately documented | **Met** | `FINAL-ATS-COMPATIBILITY.md`; no platform claimed production-supported |
| Backup and restore verified | **Met locally, including the S3 path (stand-in); not on the server** | backup-e2e: the local dump and the S3 copy are each restored into a clean Postgres; corrupted, missing and truncated copies fail. The server has no backup cron, and the real bucket is unverified |
| Monitoring tested where infrastructure permits | **Met locally; real channel BLOCKED; outside uptime monitor missing** | ops-e2e (worker and database stopped on purpose), healthcheck-e2e. No real webhook or chat id yet. Production went down unnoticed because nothing outside the server watches it |
| Final deployment verified where authorized | **Not done** | No authorization to deploy; and the server is unreachable (HTTPS and SSH time out) |
| Student onboarding documentation complete | **Met** | `FINAL-STUDENT-ONBOARDING.md`, `/privacy`, in-app feedback |
| Remaining blockers explicit | **Met** | §3 below, `FINAL-KNOWN-LIMITATIONS.md` |

## 2. Beta readiness (brief, section 14)

| Required | Status |
|---|---|
| Secure individual accounts | Done: Argon2, hashed sessions, CSRF guard, sign out everywhere, optional Google sign-in |
| Candidate data ownership and isolation | Done and tested (isolation-e2e) |
| Profile and resume management | Done (existing; covered by api-smoke and feature-smoke) |
| Clear consent | AI help off by default with a plain explanation; consent steps on employer sites always the student's |
| Usage limits and abuse prevention | Per-student daily limits; per-IP sign-in limits; closed-beta sign-up list on the web (FX-22) and Telegram (FX-26); account pausing (FX-24) |
| Data deletion | Delete account (password or typed confirmation); export everything first |
| Privacy explanation | `/privacy` (not legally reviewed) |
| Support and troubleshooting | Onboarding guide §8–9; in-app feedback with replies; alert on each message |
| Approval instructions | Onboarding guide §5 |
| Clear outcome tracking | Confirmed / sent, not confirmed / not known, with the student's own confirmation step |
| Feedback mechanism | Settings → Beta feedback, sidebar link, admin inbox (`/api/admin/feedback`) |
| Support procedure | §4 below |

## 3. Launch blockers (in order)

0. **Get the server back** (AWS console: instance state, status checks, security group) and **add an outside uptime monitor** — runbook, "Before anything".
1. **Deploy `final-release`** (your authorization) — `FINAL-DEPLOYMENT-RUNBOOK.md`.
2. **Install backups, verification and the health check on the server**, and confirm one night's backup and its S3 copy (`deploy/verify-backup.sh --from-s3`).
3. **Give alerts a channel** (webhook or Telegram chat id) and confirm the test alert arrives.
4. **Set `SIGNUP_ALLOWED_EMAILS`** to the invited students.
5. **Find what is spending the Groq key** (rotate it if it isn't production), then **decide the AI plan**: a paid tier with a key only production uses, or the beta with AI help off. Then run the live AI evaluation.
6. **Approve the first supervised real applications** (`FINAL-ATS-COMPATIBILITY.md` §5), starting with Greenhouse, Lever and Ashby, and watch them.

Not blockers for 5–10 supervised students, but before a paid pilot: legal review of the privacy notice and a named grievance contact; the hosting-region decision; an independent penetration test; email verification; SMTP for "Send it for me".

## 4. Support procedure for the beta

- **Channels.** Students: Settings → Beta feedback (in-app), and a direct contact you give them at onboarding for urgent cases. You: the alert channel (each feedback message and each operations problem), and `GET /api/admin/feedback?status=new`.
- **Daily.** Read new feedback and reply in the inbox (`PATCH /api/admin/feedback/{id}` with `status` and `reply`); check `GET /api/admin/alerts` and `GET /api/admin/metrics?days=1` (runs started, sent, stuck, unknown).
- **Unknown or unconfirmed submissions.** Contact the student the same day: they check their email and answer in MATRIX. Never resubmit for them.
- **Wrong value submitted, duplicate, or a submission without approval.** Stop the beta's cloud-browser use (`dc stop worker`), tell the student, write to the employer with them if needed, and fix with a regression test before restarting.
- **Data requests.** Students export and delete themselves; for anything else, act within a week and record it.
- **Abuse, a lost phone, or a student who wants to stop for now.** Pause the account (`POST /api/admin/users/{id}/suspend`, runbook §8). It keeps their data; resume when settled.
- **Security issue.** Rotate the affected secret (`.env`), `dc up -d`, sign everyone out (`DELETE FROM sessions`), tell the students what happened.
