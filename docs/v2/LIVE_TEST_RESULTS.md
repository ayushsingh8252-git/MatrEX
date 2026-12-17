# Live test results

17 December 2026. "Live" below means a real, running MATRIX stack (API, PostgreSQL, Chromium worker) built from this source on a local machine. **No employer site, AI provider or mail provider was contacted, and nothing was submitted to anyone.**

## Real-world applications

| Measure | Count |
|---|---|
| Live employer forms opened in this work | **0** (latest are the audit's 53 pages, network cut) |
| Real applications submitted | **0** |
| Submissions confirmed by an employer | **0** |
| Emails confirmed delivered by a provider | **0** (no provider adapter connected) |

## Automated suites (final run of each)

| Suite | Tier | Environment | Passed | Failed |
|---|---|---|---|---|
| `cargo test --locked` | A | `rust:1-bookworm` container | 170 | 0 |
| `scripts/fill-fixtures.mjs` | B | jsdom | 91 | 0 |
| `scripts/egress-e2e.mjs` | C | worker image, `--network none` | 114 | 0 |
| `scripts/ats-regression.mjs` | C | worker image, `--network none` | 113 | 0 |
| `scripts/api-smoke.mjs` | C2 | clean stack | 101 | 0 |
| `scripts/browser-e2e.mjs` | C2 | stack + worker, mock site, mock Claude, SMTP sink | 90 | 0 |
| `scripts/reliability-e2e.mjs` | C2 | stack + worker, mock site, SMTP sink | 61 | 0 |
| `scripts/feature-smoke.mjs` | C2 | stack, mock Groq | 131 | 0 |
| `scripts/llm-e2e.mjs` | C2 | stack, mock Claude | 35 | 0 |
| `scripts/extension-e2e.mjs` | C2 | stack, mock Claude | 45 | 0 |
| `scripts/limits-e2e.mjs` | C2 | stack | 20 | 0 |
| `npm run build` | — | local | built | — |
| **Total checks** | | | **971** | **0** |

Not run: `google-e2e`, `telegram-e2e` (untouched areas) and `ai-live-e2e` (needs real AI keys).

### Runs that failed first

| Suite | First result | Cause | Resolution |
|---|---|---|---|
| egress-e2e | hung after all checks passed | The proxy's `close()` waited on open tunnels | **Bug fixed** in `worker/egress.mjs`: sockets are destroyed on close |
| browser-e2e | 75/90, then 84/90, then 86/90 | My setup: no AI mock, then the wrong mock, then a Groq-shaped mock where the suite expects Claude | Correct mock: 90/90. The 86/90 run showed the MX-07 change working (a stream with no finish reason was refused) |
| reliability-e2e | 60/61: "a browser lost after Submit leaves it unverified" saw `handoff` + `SUBMITTING` | **A real race, from before this work:** the run and its submission were updated in two statements | **Fixed** in `routes/worker.rs` (one atomic statement); 61/61 |
| feature-smoke | 116/124 | My setup: Claude mock configured, suite needs the Groq mock | Correct mock: 131/131 |
| restore drill | three tries | My script: a quoting bug and a wait that caught Postgres's temporary init server | Fixed; passed |
| several | no result | Docker Desktop dropped connections under two parallel Rust builds | Rerun one at a time |

## Behaviour checked on the running stack

| Check | Result |
|---|---|
| Migrations 0029, 0030 applied by the API at start | 30 of 30 recorded |
| Run orphaned in "Preparing" (10 minutes stale) | Resumed by the sweeper within a minute; advanced to asking the candidate |
| Run already resumed twice | Ended as failed: "Nothing was sent. You can start again." |
| Delivery webhook, wrong secret | 401 |
| Unknown Message-ID / an "opened" event | Counted as unknown / ignored; nothing changed |
| "delivered" | `delivery_status = delivered`, submission **still `submitted_unverified`** |
| "hard-bounce" with reason | Submission `bounced`, reason stored, candidate told on the run, list shows "Bounced" |
| "delivered" after the bounce | Did not undo the bounce |
| 32 sign-ins with 32 different emails from one address | 30 allowed (4 earlier + 26), then 429; another address unaffected |
| Restore drill (`deploy/restore-test.sh`) | 43 tables, every row count equal, migrations 30 of 30. The uploads archive unpacked, but this stack had no files in it |
