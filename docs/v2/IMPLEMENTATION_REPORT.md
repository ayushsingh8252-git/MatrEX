# Implementation report: MATRIX V2, pass 1

17 December 2026. Scope delivered: **Phase 0 (audit and plans) and Phase 1 (critical fixes)**, plus one reliability defect found while testing. Phases 2–12 were not started, as the brief requires: "Do not proceed to broader ATS expansion while critical security and reliability failures remain." Each phase is listed in REMAINING_ISSUES.md.

## Headline numbers

| Measure | Value |
|---|---|
| Automated checks passing | 971 of 971 across 11 suites |
| New automated checks | 114 egress, 8 + 1 form-filler, 22 Rust unit tests |
| Live employer forms opened | 0 |
| Real applications submitted | 0 |
| Confirmed submissions | 0 |
| ATS at "production-supported" | 0 |

## What changed

### Security
- `worker/egress.mjs` (new): an egress proxy that every Chromium connection goes through. It checks every resolved address against a full special-purpose table, connects to the address it checked, allows web ports only, and logs each refusal with its reason. Wired into `worker/main.mjs` and `worker/probe.mjs`.
- `worker/guard.mjs`: uses the same address table; its DNS cache now expires.
- `server/src/routes/extension.rs`: labels that read like instructions are never sent to the AI; the AI's pick of a sensitive field must match the label's topic.
- `server/src/auth.rs`, `routes/auth.rs`, `routes/admin.rs`: per-address limits on sign-in (30 / 15 min), sign-up (20 / hour) and admin-token failures (10 / 15 min).
- `serde_json` 1.0.157.

### AI correctness
- `server/src/answer_drafts.rs`: the question gate is an allow-list, so personal-fact questions always go to the candidate.
- `server/src/factcheck.rs`: `Grounding { candidate, job_identity, job_text }` and `unsupported_claim`. It checks numbers as whole tokens and in words, plus skills, credentials, seniority, status claims, employers, unknown proper nouns, links, bare domains and cut-off text. `faithful` (resume lines) gains the number-word, credential and seniority checks.
- `server/src/routes/agent.rs`: the email opening is checked with the same grounding.
- `server/src/llm.rs`: 30 s to the first response, 20 s of stream silence; a stream with no finish reason or no text is not success.

### Email
- `server/src/config.rs`: `smtp_settings` accepts both forms and refuses half a setup; `EMAIL_WEBHOOK_SECRET`.
- `server/src/mailer.rs`: Message-ID on every application email.
- `server/src/submissions.rs`, `routes/email_events.rs` (new), migration `0030_email_delivery.sql`: `message_id`, `delivery_status`, a `bounced` submission state, and `POST /api/email/events`.

### Reliability
- `server/src/routes/agent.rs`: orphaned-run sweeper, started from `main.rs`.
- `server/src/routes/worker.rs`: a lost browser after Submit hands the run over and closes its submission in one statement.
- Migration `0029_indexes.sql`: 10 missing foreign-key indexes and the sweeper's index.
- `deploy/restore-test.sh` (new): restore drill.

### Forms and UI
- `extension/fill.js`: the "someone else" guard (emergency contact, parents, spouse, alternates, references).
- `src/pages/Applications.tsx`: accurate notice and a delivery badge; `src/pages/AgentRun.tsx`: bounced and delivered states. `delivery` was added to the applications API.

### Process
- `.github/workflows/ci.yml` (new): every push and pull request.
- `scripts/egress-e2e.mjs`, `scripts/fixtures/forms/other-person.html` (new); `scripts/browser-e2e.mjs`: clearer diagnostic on the private-address check.
- `docs/v2/`: this report and the ten documents beside it.

## Compatibility

- API: one field added (`delivery` on applications; `deliveryStatus`, `deliveryAt` on submissions) and one endpoint added. Nothing removed.
- Start-up is stricter: a half-configured mail setup now stops the API with a clear message instead of turning email off silently.
- Database: two additive migrations, both applied by the API on start and verified on an empty database.

## Evidence

Test commands, environments and every first failure: LIVE_TEST_RESULTS.md. Defects and root causes: FAILURE_ANALYSIS.md.

## Not done, and why

- **No real application was submitted.** The brief forbids it without the candidate's explicit authorisation, and none was given.
- **No commit was made.** Committing and pushing need the owner's go-ahead.
- Adapters, analytics and the new pages (Phases 2–12) wait for the gate in IMPLEMENTATION_PLAN.md.
