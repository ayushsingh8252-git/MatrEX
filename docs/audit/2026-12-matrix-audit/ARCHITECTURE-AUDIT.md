# Architecture audit

Audited 16–17 December 2026: the working tree on `main` (commit `3c9bcd8` plus uncommitted work).

## What runs

```mermaid
flowchart LR
  U[Candidate] --> W[React web app]
  U --> T[Telegram]
  U --> X[Chrome extension]
  W --> C[Caddy, HTTPS]
  X --> C
  C --> A[Rust API]
  T <--> A
  A --> D[(PostgreSQL 17)]
  A --> F[(Uploads volume)]
  B[Browser worker, Playwright] -->|asks for work| A
  B --> E[Company career pages]
  A -->|crawler| E
  A --> G[Groq: text]
  A --> V[Gemini: screenshots]
  A --> M[SMTP]
  A -.-> L[Langfuse tracing, optional]
```

| Part | Technology | State |
|---|---|---|
| Web app | React 19, TypeScript 7, Vite 8, Tailwind 4 | Builds cleanly |
| API | Rust, axum 0.8, sqlx 0.8, one process | Works; holds every background job too |
| Database | PostgreSQL 17, 28 migrations, 43 tables | Works; pool of 10 connections |
| Browser worker | Node, Playwright 1.65.2, one Chromium, one task at a time | Works; crashed under memory pressure |
| Extension | Manifest V3, shares `extension/fill.js` with the worker | Works |
| Queue | The `agent_runs` table, with leases | Works for browser work only |
| Redis / Celery | **Not used.** Background jobs are `tokio::spawn` tasks | See below |
| Deployment | Docker Compose and Caddy on one EC2 host | Not inspected live |

## The application flow, as built

| Stage | Where | Notes |
|---|---|---|
| Company discovery | `seed/companies.json` | Hand-kept list of 105 companies, not automatic |
| Job discovery | `crawler/` | 38 automated sources, every 6 h. 67 companies have no automated source |
| Matching | `matching.rs` | Skills and role 65, experience 20, location 15 |
| Opportunity report | Job and run pages | There is no separate report document |
| Resume selection | `resumes` table | One resume per candidate, plus tailored versions |
| Filling | `worker/forms.mjs`, `extension/fill.js` | Cloud browser or extension |
| Validation | `forms.mjs`, optional Gemini check | Reads the form back before approval |
| Approval | `routes/agent.rs`, `submissions` | Enforced on the server, not just the screen |
| Submission | `routes/worker.rs`, `mailer.rs` | At most one live submission per application |
| Confirmation | `routes/worker.rs` | Page text, optional Gemini reading, or the candidate |
| Audit trail | `audit_log`, `submissions` | Text, resume hash, approver, time, evidence |

## Strengths

- **The approval gate is in the database and API.** Sending before approval returned 409.
- **The worker is kept apart.** It has its own network, no database route and no provider keys.
- **One filler for the extension and the worker**, so a fix reaches both.
- **Browser work survives restarts.** A lost "submitting" task becomes "unverified", never a blind resend.
- **AI is optional.** With every provider unreachable, applications still reach approval.

## Weaknesses

| # | Weakness | Evidence | Issue |
|---|---|---|---|
| 1 | Preparation runs in an in-memory task. If the API dies, the run stays "Preparing" | Simulated; still stuck after 4 min | MX-12 |
| 2 | One API process holds HTTP, crawler, Telegram and timers. A second copy would run them twice | Code reading | – |
| 3 | No AI gateway: one key per provider, no health tracking, no failover between providers | Mock tests | MX-05 |
| 4 | One worker, one Chromium, one task | Code; crashes seen | MX-17 |
| 5 | Vendor logic is spread over `ats.rs`, `sources.rs`, `forms.mjs` and `fill.js`; no adapter interface | Code reading | – |
| 6 | Uploads sit on one host's disk | Compose file | – |
| 7 | `routes/agent.rs` (2,058 lines) mixes HTTP, state changes, drafting and email | Line count | MX-27 |

None of these calls for a rewrite. [V2-ARCHITECTURE.md](V2-ARCHITECTURE.md) changes them one at a time.
