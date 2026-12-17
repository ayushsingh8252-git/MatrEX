# Implementation plan

No rewrite. The Rust API, PostgreSQL, the Playwright worker, the shared filler and the approval gate stay. Each phase ends with: its own tests, the full regression run, migrations applied to an empty database, and a note of what is still incomplete.

## Phase 1: critical fixes (done in this pass, except where marked)

| Item | Status |
|---|---|
| A. Browser egress: proxy, all ranges, redirects, rebinding, metadata | Done, 114 tests |
| B. AI answers: allow-list gate, grounded fact check, label guard | Done; a candidate-fact allow-list *table* (per-fact evidence) is Phase 5 |
| C. SMTP names, start-up validation, Message-ID, delivery states, bounce webhook | Done; **a provider adapter (SES/Postmark/mailbox poller) is not connected** |
| D. Stuck runs: sweeper; idempotency kept | Done for "Preparing". Browser-side recovery already existed (lost lease → hand-over) |
| E. Emergency contact, status labels, AI timeouts, CI, serde_json, indexes, per-IP limits, restore drill | Done. **AI daily budget in money (MX-24) and a second text provider (MX-05) are not done** |

## Phase 2: adapter framework (next)

`worker/adapters/` with one interface: `detect, identifyVersion, openApplication, authenticateOrRequestCandidate, inspectForm, identifyFields, mapCandidateData, fillField, uploadResume, handleValidation, nextStep, inspectRemainingSteps, prepareSubmission, captureSubmissionEvidence, classifyFailure`. The existing functions in `worker/forms.mjs` become the `generic` adapter unchanged; vendor adapters override only what differs. Each adapter gets its own fixture directory and runs in `ats-regression`.

## Phase 3: vendor order

Keka → Workable → custom → Lever; then Greenhouse, Ashby, SmartRecruiters; then Workday, iCIMS. Each starts with live read-only inspection (tier D) of at least five forms.

## Phase 4–6: form understanding, candidate data, uploads

- Shadow DOM traversal and multi-step navigation in the cloud browser (MX-20, MX-21).
- A per-field record: label, type, required, data source, confidence, value or reason blank, validation result. Stored per execution.
- Candidate data categories as explicit keys, never substituted for each other (the emergency-contact guard is the first of these).
- Upload verified by the form's own feedback, never by assigning the file.

## Phase 7: execution state machine

Map today's stored statuses onto the 19 V2 states in `run_state.rs` (it already derives a public state), add `execution_events` (from, to, at, by, reason) as the audit trail, and refuse moves the table doesn't allow (already the rule in `move_run`).

## Phase 8–9: failure records and analytics

Tables `executions`, `execution_fields`, `execution_failures`, with an `is_fixture` flag and a `channel` (form or email). Per-ATS, per-employer, per-URL, per-day metrics with numerator, denominator and Wilson intervals. Email and form outcomes are never combined.

## Phase 10–12: tests, support levels, UI

Adapter regression suites, the level ladder in ATS_SUPPORT_MATRIX.md computed from data, an ATS performance page, and an execution detail page.

## Gate before Phase 3

Do not add vendors until: this work is committed; CI is green on GitHub; a delivery adapter is connected; and a supervised pilot of real, approved applications has produced the first confirmed submission.
