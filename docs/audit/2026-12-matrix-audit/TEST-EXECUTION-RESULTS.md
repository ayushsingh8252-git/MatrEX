# Test execution results

Run 16–17 December 2026 in separate Docker projects. "Mock" means fake AI, mail, Telegram, Google or employer sites.

## Project suites, final run

| Command | Environment | Passed | Failed | Exit |
|---|---|---|---|---|
| `npm run build` | Local | Build | – | 0 |
| `cargo test --locked` | Container | 148 | 0 | 0 |
| `node scripts/fill-fixtures.mjs` | Fixtures | 82 | 0 | 0 |
| `node scripts/ats-regression.mjs` | Fixtures | 113 | 0 | 0 |
| `node scripts/api-smoke.mjs` | Clean local stack | 101 | 0 | 0 |
| `node scripts/feature-smoke.mjs` | Mock AI | 131 | 0 | 0 |
| `node scripts/browser-e2e.mjs` | Mock site and AI | 90 | 0 | 0 |
| `node scripts/reliability-e2e.mjs` | Mock site and mail | 61 | 0 | 0 |
| `node scripts/limits-e2e.mjs` | Mock | 20 | 0 | 0 |
| `node scripts/google-e2e.mjs` | Mock Google | 46 | 0 | 0 |
| `node scripts/llm-e2e.mjs` | Mock AI | 35 | 0 | 0 |
| `node scripts/extension-e2e.mjs` | Mock AI | 45 | 0 | 0 |
| `node scripts/telegram-e2e.mjs` | Mock Telegram | 16 | 0 | 0 |
| `node scripts/ai-live-e2e.mjs` | **Real Groq and Gemini**, mock site | 25 | **3** | **1** |
| `corrected-tests/ai-live-e2e.corrected.mjs` | **Real Groq and Gemini**, mock site | 28 | 0 | 0 |

Some scripts need environment variables; each lists them in its header comment.

## The three outdated checks

`ai-live-e2e.mjs` is unchanged. The corrected copy is separate.

| Old expectation | Why it is outdated | Corrected |
|---|---|---|
| Gemini finds "I'm interested" | A rule in `worker/forms.mjs:109` now finds it without AI | Uses "Count me in", which no rule knows. Gemini found it |
| Metrics count a button search | Follows from the first | Passes |
| Joining time maps to `notice_period` | `notice_days` is also a valid field | Accepts both |

## Runs that failed first

| Suite | First result | Cause |
|---|---|---|
| reliability-e2e | Stopped at 7 of 8, then 59 of 61 | Race inside the test; then a Chromium crash for lack of memory |
| browser-e2e | 84 of 90, then no result | My setup: AI mock missing, then a leftover container |
| api-smoke | 98 of 101 | Database already used by other suites |
| feature-smoke | 96 checks | Run without the AI mock, so AI checks did not run |
| ai-live corrected | 12 of 28 | My setup: wrong AI settings. Kept as the "all providers down" evidence |

## Audit tests

| Test | Sample | Environment | Where |
|---|---|---|---|
| Live form filling | 53 pages, 19 companies | Real sites, network cut, nothing sent | `evidence/results/probe.jsonl` |
| Built-in form audit | 19 companies | Real sites | `evidence/results/readiness.json` |
| Field accuracy | 46 fields, 6 variants | Local pages | `FORM-FIELD-ACCURACY.csv` |
| AI failure handling | 21 scenarios | Mock | `LLM-FAILOVER-TESTS.csv` |
| AI quality | 156 cases | 109 real AI calls' results, 47 rules | `AI-EVALUATION-RESULTS.csv` |
| SMTP | 20 checks | Real Gmail and mock | `SMTP-TEST-RESULTS.csv` |
| Security and recovery | – | Local | `evidence/results/chaos.txt` |

## Not run

| Test | Status | Reason |
|---|---|---|
| Email arrival in the inbox | Blocked | Needs the mailbox owner |
| Real Telegram bot, real Google sign-in | Blocked | Needs a live account; not used, to leave production alone |
| Production server checks | Blocked | No access used |
| Real employer submission | Not applicable | Excluded by the audit rules |
| Frontend unit tests | Not applicable | None exist |
| Restore from backup | Blocked | Needs the production bucket |
