# ATS implementation report (Phase 2: ATS automation engine)

## Summary

MATRIX now has one ATS adapter framework on top of the shared form engine,
an explicit application state machine enforced in the worker and derived on
the server, guarded multi-step support, shadow-DOM support, per-ATS analytics
with numerator, denominator, sample size and confidence interval, and support
levels computed from live evidence. Every vendor in the brief has an adapter
and a mock with regression tests.

**No live ATS level changed, nothing is at level 7, and no ATS is
production-supported.** That isn't a code gap. It needs live evidence:
at least 5 distinct live forms per ATS, and at least one real submission
confirmed by the employer. Getting it requires the candidate's supervised
approval, which this phase didn't have. No real employer form was submitted.

## Before and after

| ATS | Live level before | Live level after | Mock coverage after | Sample (mock) |
|---|---:|---:|---|---|
| Keka | 4 | 4 | filled, validated, upload verified, mock submit confirmed | 4 tenants, 20 known fields |
| Company site | 4 | 4 | same, plus client-side steps | 8 employer forms trimmed from live pages; 3 tallied fields |
| Workable | 3 | 3 | filled, validated, upload held | 1 form (Civica), 5 fields |
| Lever | 3 | 3 | filled, validated, upload, /thanks confirmed | 1 mock, 7 fields |
| Greenhouse | 1 | 1 | filled, validated, upload, /confirmation | 1 mock, 7 fields |
| Ashby | 1 | 1 | filled, validated, upload, thank-you | 1 mock, 5 fields |
| SmartRecruiters | 1 | 1 | shadow DOM, 2 steps, upload, thank-you | 1 mock (2 flows), 7 fields |
| Workday | 1 | 1 | detected, candidate-assisted | 1 mock |
| iCIMS | 1 | 1 | detected in an iframe, sign-in seen, candidate-assisted | 1 mock |

## Requested measures

| Measure | Result | Sample | Where |
|---|---|---|---|
| Field completion and correctness (mocks) | 54/54 known fields right (100 %) | 7 vendors, 54 fields | ATS-TEST-RESULTS.md |
| Field correctness (live) | not measurable: nothing records whether a live value was right | — | `knownFieldCorrectness: null` |
| Resume upload verified (mocks) | 10/10 | 10 forms | ATS-TEST-RESULTS.md |
| Multi-step (mocks) | 1/1 client-side flow completed; 1/1 saving flow stopped by design | 2 flows | ATS-TEST-RESULTS.md |
| Confirmed real submissions | **0** | — | — |
| Live per-ATS rates | served by `GET /api/admin/ats-analytics` from production runs; each rate with numerator, denominator, sample size, Wilson 95 % interval | production data | ATS-ADAPTER-ARCHITECTURE.md §7 |

## What was built

**Worker**

- `worker/adapters.mjs`: 9 vendor adapters plus `CUSTOM`. Detection by frame
  address, page address, apply link, then markup. Capability card (13
  capabilities) and limitations. The `Pipeline` state machine
  (SUBMITTING only after approval; illegal moves throw). `stopState`.
  Multi-step `nextOn` / `advanceStep` with a write guard.
- `worker/forms.mjs`: `fillSteps`, the shared multi-step loop used by the worker
  and the tests. `fieldCount` sees shadow DOM.
- `worker/readiness.mjs`: shadow-DOM-aware readiness check. Step buttons are
  never Submit. A later step's file box isn't asked for yet.
- `extension/fill.js`: open shadow roots (`deepAll`, `rootOf`, the web
  component's `label` attribute, visibility through shadow hosts). The
  location rule now takes "Location (City)". The extension gets the same filler.
- `worker/main.mjs`: picks the adapter. Assisted vendors stop before
  filling (`assisted_ats`). A dry run counts the fields understood. It walks
  the state machine and sends metrics and field provenance (no values) with
  every result.

**API**

- `routes/worker.rs`: `clean_metrics` keeps the worker's metrics per task
  (`draft.metrics.fill` / `.submit`): counts, flags, states, field provenance
  only. Messages for the new stop codes.
- `run_state.rs`: `pipeline_state`, the brief's state names derived from the
  database. Exposed as `pipelineState` on runs.
- `ats_analytics.rs` + `GET /api/admin/ats-analytics`: the 13 measures per ATS
  (live jobs only; MATRIX browser submissions only), each with numerator,
  denominator, sample size, a `smallSample` flag and a Wilson 95 % interval.
  No combined success rate. `qualification` gives the level (0–7) and whether
  the ATS is production-supported, from live evidence only: real runs plus
  the nightly read-only checks; fixtures never count.

**UI**

- The run page shows the application's state in plain words ("Waiting for
  your approval", "Sent, not confirmed", "Confirmed by the employer's page", …).

**Tests and tooling**

- 6 new vendor mocks (Greenhouse, Lever, Ashby, SmartRecruiters with steps and
  a saving variant, Workday, iCIMS with its iframe) and 59 new regression
  checks in `scripts/ats-regression.mjs` (113 before, 172 now). They include adapter
  detection on the forms trimmed from live pages, and a per-vendor accuracy tally.
- Rust tests for the pipeline states, analytics and qualification
  (175 in total).
- `scripts/test-all.sh`: every suite in one pass, isolated (test keys, mocks,
  crawl off, nightly check deferred), with an isolation check at the end.
- CI: `cargo audit` failed on GitHub for the pushed commits because of two
  advisories in crates sqlx lists but never compiles (`libsqlite3-sys`, `rsa`).
  They are now ignored with the reason in `server/.cargo/audit.toml`, and a new
  CI step fails if either is ever compiled.

## Kept as it was

The egress proxy, the AI fact check, email handling and delivery tracking,
the approval gate, once-only submission, and the lost-lease rules. Adapters
can only stop the worker earlier.

## Unsupported scenarios

- Any login or account creation (Workday, iCIMS, sign-in walls): the candidate does it.
- Any CAPTCHA: the candidate does it in the live view, or on the page.
- Steps that send answers to the employer before approval: stopped, candidate-assisted.
- Closed shadow roots.
- Greenhouse education/employment repeaters; Lever location suggestions.
- Questions without a saved answer: asked, never invented (open "why" questions
  may get an AI draft that the fact check grounds and the candidate approves).

## Remaining blockers

1. **Live evidence.** The qualification needs at least 5 distinct live forms per
   ATS and at least 1 real submission confirmed by the employer, with the
   candidate's explicit, supervised approval. The nightly read-only check
   already counts live forms in production, so levels 2–6 can rise from it
   and from real runs.
2. **Field correctness in production** has no ground truth. A candidate
   "this was wrong" signal on the approval screen would make it measurable.
3. **Vendor mocks are shaped, not trimmed.** Greenhouse, Lever, Ashby,
   SmartRecruiters, Workday and iCIMS mocks were written from public structure.
   They should be replaced with forms trimmed from live pages once live checks
   run.
