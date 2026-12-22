# Final production readiness: MATRIX `final-release`, 23 December 2026

Two different things are assessed here: the **code** on `final-release`, and the **system running** at matrix.ayushships.in. They are not the same today, because nothing from this release is deployed.

## 1. Acceptance gates (from the brief, section 19)

| Gate | Status | Evidence / what's missing |
|---|---|---|
| All actionable P0 defects fixed | **Met** | FX-01 (Apply Anywhere 500 after migration 0034) fixed by 0035; e2e suites pass |
| All actionable P1 defects fixed or blocked externally | **Met** | FX-18 (OOM under sign-in bursts) fixed. P1 items left are external: live AI eval (quota), real submissions (approval), deployment (authorization) |
| Existing functionality preserved | **Met** | Full suite on the final commit (`FINAL-ENGINEERING-REPORT.md` §5); no test removed or loosened |
| Relevant automated tests pass | **Met** | 17 suites, 1,402 checks, 0 failed on `d24fa8a`, the last code commit (`FINAL-ENGINEERING-REPORT.md` §5) |
| No known critical security vulnerability | **Met in code; not in production** | `FINAL-SECURITY-AUDIT.md`. Production lacks CSRF, CSP and the closed-beta sign-up until deployed |
| Student account isolation verified | **Met** | isolation-e2e 65/65 |
| Approval enforced server-side | **Met** | reliability-e2e, browser-e2e |
| Duplicate submission protection verified | **Met** | reliability-e2e "three at once: one may press Submit", "isn't submitted a second time" |
| Ambiguous submissions handled safely | **Met** | reliability-e2e: unknown outcome never pressed again; no automatic retry |
| AI candidate factuality validated | **Partially met** | Guards validated against a lying model (19/19). Real-model evaluation **BLOCKED** (Groq quota) |
| Resume handling tested | **Met** | api-smoke (upload, download, delete, content check), extension-e2e (served to the extension), ATS regression (uploads, refused types and sizes) |
| ATS compatibility accurately documented | **Met** | `FINAL-ATS-COMPATIBILITY.md`; no platform claimed production-supported |
| Backup and restore verified | **Met locally; not on the server** | verify-backup restored the stored dump into a clean Postgres (migrations 1..37); the server has no backup cron |
| Monitoring tested where infrastructure permits | **Met locally; real channel BLOCKED** | ops-e2e (worker and database stopped on purpose), healthcheck-e2e; no real webhook or chat id yet |
| Final deployment verified where authorized | **Not done** | No authorization to deploy |
| Student onboarding documentation complete | **Met** | `FINAL-STUDENT-ONBOARDING.md`, `/privacy`, in-app feedback |
| Remaining blockers explicit | **Met** | §3 below, `FINAL-KNOWN-LIMITATIONS.md` |

## 2. Beta readiness (brief, section 14)

| Required | Status |
|---|---|
| Secure individual accounts | Done: Argon2, hashed sessions, CSRF guard, sign out everywhere, optional Google sign-in |
| Candidate data ownership and isolation | Done and tested (isolation-e2e) |
| Profile and resume management | Done (existing; covered by api-smoke and feature-smoke) |
| Clear consent | AI help off by default with a plain explanation; consent steps on employer sites always the student's |
| Usage limits and abuse prevention | Per-student daily limits; per-IP sign-in limits; closed-beta sign-up list (FX-22) |
| Data deletion | Delete account (password or typed confirmation); export everything first |
| Privacy explanation | `/privacy` (not legally reviewed) |
| Support and troubleshooting | Onboarding guide §8–9; in-app feedback with replies; alert on each message |
| Approval instructions | Onboarding guide §5 |
| Clear outcome tracking | Confirmed / sent, not confirmed / not known, with the student's own confirmation step |
| Feedback mechanism | Settings → Beta feedback, sidebar link, admin inbox (`/api/admin/feedback`) |
| Support procedure | §4 below |

## 3. Launch blockers (in order)

1. **Deploy `final-release`** (your authorization) — `FINAL-DEPLOYMENT-RUNBOOK.md`.
2. **Install backups, verification and the health check on the server**, and confirm one night's backup and its S3 copy.
3. **Give alerts a channel** (webhook or Telegram chat id) and confirm the test alert arrives.
4. **Set `SIGNUP_ALLOWED_EMAILS`** to the invited students.
5. **Decide the AI plan**: a paid Groq tier, or run the beta with AI help off. Then run the live AI evaluation.
6. **Approve the first supervised real applications** (`FINAL-ATS-COMPATIBILITY.md` §5), starting with Greenhouse, Lever and Ashby, and watch them.

Not blockers for 5–10 supervised students, but before a paid pilot: legal review of the privacy notice and a named grievance contact; the hosting-region decision; an independent penetration test; email verification; SMTP for "Send it for me".

## 4. Support procedure for the beta

- **Channels.** Students: Settings → Beta feedback (in-app), and a direct contact you give them at onboarding for urgent cases. You: the alert channel (each feedback message and each operations problem), and `GET /api/admin/feedback?status=new`.
- **Daily.** Read new feedback and reply in the inbox (`PATCH /api/admin/feedback/{id}` with `status` and `reply`); check `GET /api/admin/alerts` and `GET /api/admin/metrics?days=1` (runs started, sent, stuck, unknown).
- **Unknown or unconfirmed submissions.** Contact the student the same day: they check their email and answer in MATRIX. Never resubmit for them.
- **Wrong value submitted, duplicate, or a submission without approval.** Stop the beta's cloud-browser use (`dc stop worker`), tell the student, write to the employer with them if needed, and fix with a regression test before restarting.
- **Data requests.** Students export and delete themselves; for anything else, act within a week and record it.
- **Security issue.** Rotate the affected secret (`.env`), `dc up -d`, sign everyone out (`DELETE FROM sessions`), tell the students what happened.
