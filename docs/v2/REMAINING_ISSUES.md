# Remaining issues

Ordered by what blocks a production claim first. IDs are the audit's (`KNOWN-ISSUES.csv`) where one exists.

## Blocking

| # | Issue | Why it blocks |
|---|---|---|
| 1 | All of this work, and the audit's MX-06 work, is **uncommitted** | Exists on one machine only; CI has never run |
| 2 | **0 confirmed real submissions** | No ATS can be called supported; no rate can be measured |
| 3 | No delivery provider connected to `/api/email/events` | Bounces remain invisible in production until an adapter (SES/Postmark/SendGrid webhook, or a bounce-mailbox poller) posts to it |
| 4 | MX-05: one AI key and ~100 requests a day for all users; no second text provider | Drafting and label matching stop for everyone when the quota ends |
| 5 | Privacy notice, consent record, 18+ statement (`docs/DPDP-REVIEW.md`) | Legal, before public use |
| 6 | Production server not inspected | Its configuration and data are unknown |

## Phases not started (see IMPLEMENTATION_PLAN.md)

| Phase | Item |
|---|---|
| 2 | Common adapter interface and per-vendor adapters |
| 3 | Vendor work beyond what exists (Keka, Workable, Lever, custom) |
| 4 | Shadow DOM (MX-20); multi-step in the cloud browser (MX-21); Country / Preferred location / work-authorisation yes-no left blank (MX-22) |
| 5 | Per-fact evidence table (candidate-fact allow-list with sources) |
| 6 | Upload verification by the form's own response |
| 7 | The 19 explicit states and an `execution_events` audit table |
| 8 | Structured failure records with the V2 codes |
| 9 | Execution analytics tables and metrics |
| 12 | ATS performance page; execution detail page |

## Known open defects

| ID | Issue |
|---|---|
| MX-24 | No daily or monthly AI budget in money; Gemini calls have no price |
| MX-09 | `gemini-flash-latest` too slow to be a useful fallback |
| MX-17 | One worker, one task at a time; memory limits |
| MX-23 | One robots.txt network error skips a source for the whole crawl |
| MX-28 | "Enter the emailed code" pages read as errors |
| MX-29 | `POST /api/admin/crawl` holds the request for the whole crawl |
| MX-25 | `api-smoke` fails on a used database (suites still need fresh stacks) |
| MX-27 | `memory::get` unused; `agent.rs` over 2,000 lines |
| MX-31 | chrono and ttf-parser flagged unmaintained |
| — | Per-IP limits are per process (fine for one API instance; use Redis for several) |
| — | Without a proxy in front (local dev), every client shares the "direct" address for the per-IP limits |
| — | Webhook reply miscounts a late "delivered" after a bounce as `unknownMessage` |
| — | `cover_letter.rs` still checks numbers against candidate + job text together (the form answers and email openings no longer do) |
