# MATRIX V2: current state

Updated 22 December 2026 by the post-merge audit (`PRODUCTION-READINESS-AUDIT.md`) and the ATS compatibility work (`ATS-COMPATIBILITY-REPORT.md`, branch `ats-compat`). Baseline: the 16–17 December 2026 audit (`docs/audit/2026-12-matrix-audit/`), checked against the source on 17 December 2026. Every claim below names its evidence. "Mock" means a fake AI, mail server, employer site or Google.

## What the system is

| Part | Where | Role |
|---|---|---|
| API | `server/` (Rust, axum, sqlx) | Accounts, profile, discovery, matching, agent runs, approval, submission record, email |
| Database | PostgreSQL, `server/migrations/` (33 files) | All state, including `agent_runs`, `agent_steps`, `submissions` |
| Cloud browser | `worker/` (Node, Playwright Chromium) | Opens apply pages, fills, checks readiness, submits after approval |
| Form filler | `extension/fill.js` | One filler shared by the browser extension and the cloud browser |
| Web app | `src/` (React, Vite) | Candidate UI |
| AI | `server/src/llm.rs` | Groq or Anthropic for text, Gemini for screenshots; optional, with consent |

Approval is mandatory: `submissions::begin` refuses without a stored approval step, and a partial unique index allows one live submission per application (`0028_submissions.sql`, `0030_email_delivery.sql`).

## Works (evidence exists)

| Capability | Evidence |
|---|---|
| Job discovery: 190 open jobs at 33 companies in one live crawl | Audit, ATS-COMPATIBILITY-REPORT.md |
| Form filling on live pages, nothing sent (network cut) | 53 pages at 19 companies, audit `evidence/results/probe.jsonl` |
| Field accuracy on a 46-field control form | 135/150 known fields correct (90.0%); emergency-contact error now fixed (below) |
| Approval gate and once-only submission | Code: `submissions::begin`, unique index; `reliability-e2e.mjs` (mock site) 61/61 |
| SMTP login and a real Gmail acceptance | Audit SMTP-TEST-RESULTS.csv; arrival not confirmed by a person |
| Readiness verdicts on saved employer pages | `scripts/ats-regression.mjs` 113/113 (run today) |

## Partly implemented

| Capability | State |
|---|---|
| ATS support | Live, read-only (22 December 2026): forms reached and filled on Greenhouse, Lever, Ashby, Workable, Recruitee, Keka, Teamtailor, Breezy and JazzHR, stopping at employer questions, CAPTCHAs and consents; Workday, iCIMS and SuccessFactors handed to the candidate or stopped by anti-bot pages. No vendor has a confirmed real submission. See ATS-COMPATIBILITY-REPORT.md and ATS_SUPPORT_MATRIX.md |
| Multi-step forms | Extension handles pages one at a time; cloud browser stops after step 1 (MX-21) |
| Resume upload | Assigned to the file box; acceptance proven on 25 of 47 live pages (audit) |
| Status model | Stored statuses (`run_state::allowed`) plus a derived public state; not yet the 19 explicit V2 states |
| Failure codes | Stop codes (`agent_runs.stop_code`) and readiness codes exist; not the V2 taxonomy (FAILURE_TAXONOMY.md) |
| Email delivery | Message-ID, delivery status and a bounce webhook now exist (below); no provider adapter is connected yet |
| Apply Anywhere (22 December 2026) | A pasted job link becomes the candidate's own job and goes through the same agent and approvals. Proven end to end on a fixture employer site (`apply-anywhere-e2e.mjs`). Reading checked live on 63 public postings (22 December 2026): 52 of 53 open, reachable ones read on 12 ATS and SAP's own site; Keka and Recruitee added. Nothing filled or sent; no real submission. See APPLY-ANYWHERE.md |
| Submission outcome (migration 0033) | Every finished submission is `confirmed`, `unconfirmed` (sent, no proof), `unknown` (can't tell whether it was sent: page broke after Submit, mail server silent, restart mid-send) or `failed`. Unknown is never retried; the candidate is asked to check. `reliability-e2e.mjs` |

## Only shown with mocks

Final submission on an employer's site, captcha hand-over, Telegram, Google sign-in, resume tailoring, cover letters, "Ask MATRIX", recovery from email failures, the new delivery webhook.

## Not verified at all

- **No application has been confirmed received by a real employer.** Confirmed submissions to date: **0**.
- The production server (matrix.ayushships.in) was not inspected by the audit or by this work.
- Whether the audit's two test emails arrived (needs a person to look in the inbox).

## Fixed on 17 December 2026 (this work)

| Audit ID | Fix | Proof |
|---|---|---|
| MX-01, MX-30 | All browser traffic goes through an egress proxy that refuses private, reserved, mapped, NAT64, 6to4, Teredo and internal-name destinations and connects to the address it checked (no DNS rebinding); redirects, frames, fetch and WebSockets included | `scripts/egress-e2e.mjs` 114/114, with a control that proves rebinding succeeds without the proxy |
| MX-02 | Question gate is an allow-list; the audit's 7 misses are refused | Rust unit tests |
| MX-02, MX-03, MX-07 | Grounded fact check: candidate facts kept apart from job text; whole-number tokens; numbers in words; skills, degrees, seniority, status claims, employers, links, bare domains, cut-off text | All 12 + 5 planted faults from the audit refused in unit tests |
| MX-04 | `SMTP_HOST/PORT/USER/PASSWORD` accepted; sender derived; half a setup stops start-up | 7 unit tests; the real `.env` shape resolves (values not printed) |
| MX-07, MX-08 | 30 s to first response, 20 s stream silence; streams with no finish or no text are not success | Code; existing LLM tests pass |
| MX-10 | Message-ID stored; `delivery_status` (smtp_accepted, delivered, bounced, unknown); `bounced` submission state; authenticated delivery webhook | Unit tests; SQL type-checked on a migrated database |
| MX-11 | False "nothing submitted" notice replaced; per-application delivery badge ("Sent, not confirmed", "Received", "Bounced") | Typecheck and build |
| MX-12 | Sweeper resumes runs orphaned in "Preparing" (twice), then ends them so the candidate can restart | Unit tests; SQL checked on a migrated database |
| MX-13 | Questions about another person never take the candidate's own name, phone or email, by rule, AI or `tel` fallback | `fill-fixtures.mjs` 8 new checks; they fail without the fix |
| MX-14 | Instruction-like labels never sent to AI; AI picks for sensitive fields must match the label's topic | Unit test with the audit's hostile label |
| MX-15 | Per-address limits on sign-in (all accounts), sign-up and admin-token guesses | Unit tests |
| MX-16 | serde_json 1.0.154 → 1.0.157 | Cargo.lock |
| MX-18 | CI on every push (`.github/workflows/ci.yml`); a full-stack e2e job added 22 December | Green on main (cc30be1) |
| MX-26 | Every foreign key indexed (10 were missing) | Query on a migrated database: 0 left |
| MX-33 | Restore drill script | Passed on a local stack: 43 tables equal, 30/30 migrations |
| new | Lost browser after Submit: run and submission now change in one statement (a crash or reader in between saw `handoff` + `submitting`) | reliability-e2e 61/61 (was 60/61) |

## Commit state

Apply Anywhere is merged to `main` (PR #1, cc30be1). The post-merge audit's fixes (outcome model, extraction fixes, CI e2e, restore checksums) are on branch `post-merge-audit`, not yet merged or deployed.
