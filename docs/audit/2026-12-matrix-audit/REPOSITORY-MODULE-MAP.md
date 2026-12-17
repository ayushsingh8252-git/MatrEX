# Repository and module map

"Tests" names the suites that exercise a module. No line-coverage tool is set up, so no coverage percentages are given.

| Module | Purpose | Main files | Depends on | Works today | Tests | Limits and risks | Improve |
|---|---|---|---|---|---|---|---|
| Accounts | Sign-up, sign-in, Google, sessions | `auth.rs`, `routes/auth.rs`, `routes/google.rs` | Argon2, database | Yes | api-smoke, google-e2e | No per-IP limit | Add per-IP limits |
| Company and job catalogue | Companies, jobs, search | `routes/catalog.rs`, `seed/companies.json` | Database | Yes | api-smoke | Hand-kept company list | Admin tool for sources |
| Crawler | Reads career pages | `crawler/` | reqwest, robots.txt | 38 of 38 sources on the second crawl | cargo test, live crawl | One network error on robots.txt skips a source | Retry robots.txt |
| Matching | Scores jobs | `matching.rs`, `skills.rs`, `learn.rs` | Skill list | 70.5% on its gold set | `matching_eval.rs` | 8 sample profiles only | Larger set, real outcomes |
| Company contacts | Published HR contacts | `contacts/` | Crawler client | Yes | cargo test, feature-smoke | Accuracy not measured | Hand-check a sample |
| Profile and resume | Parse, score, edit, Word export | `resume_*.rs`, `docx.rs`, `pdf_text.rs` | PDF library | Yes | cargo test, feature-smoke | Parse accuracy on real resumes not measured | Labelled resume set |
| Tailoring and cover letters | AI changes, checked | `tailor.rs`, `tailor_change.rs`, `cover_letter.rs` | Groq, `factcheck.rs` | Yes, with mocks | cargo test, feature-smoke | Checker misses several kinds of claim | Stronger fact check |
| Saved answers | Answers reused across forms | `routes/answers.rs`, `memory.rs` | Database | Yes | api-smoke, ats-regression | – | – |
| Answer drafts | AI drafts for open questions | `answer_drafts.rs` | Groq | Partly | cargo test, live AI evaluation | Lets 7 of 22 factual questions through | Allow-list |
| Apply agent | Runs an application | `routes/agent.rs`, `run_state.rs` | Everything above | Yes | browser-e2e, reliability-e2e | Very large file; stuck runs | Split; add a sweeper |
| Submissions | Single-send ledger | `submissions.rs`, migration 0028 | Database | Yes | reliability-e2e, real SMTP | Not committed | Commit it |
| Email | Sends applications | `mailer.rs`, `apply_email.rs` | SMTP server | Yes, when configured | cargo test, real SMTP | Off with the current `.env`; no bounces | Fix names; add a delivery service |
| Browser worker | Fills and submits forms | `worker/main.mjs`, `forms.mjs`, `guard.mjs` | Playwright | Yes | browser-e2e, reliability-e2e, ats-regression | SSRF gaps; first step only; one task | Egress proxy, step runner |
| Form filler | Matches and fills fields | `extension/fill.js` | – | 90% of fillable fields on a control form | fill-fixtures, ats-regression | No shadow DOM; emergency contact bug | Fix both |
| Extension | Fills in the candidate's browser | `extension/` | API | Yes | extension-e2e | Workday checked on a fixture only | Manual check on real sites |
| AI client | Groq, Gemini, Claude calls | `llm.rs`, `observe.rs` | Providers | Yes, on the happy path | cargo test, llm-e2e, live AI | No failover; bad answers count as success | AI gateway |
| Ask MATRIX | Chat assistant | `routes/assistant.rs`, `routes/chats.rs` | Groq | Yes, with mocks | feature-smoke | Live answer quality not measured | Evaluation set |
| Telegram | Sign-up, alerts, approval | `telegram/` | Bot API | Yes, with a mock | telegram-e2e | Single poller; live bot not tested | Webhook before a second API copy |
| Follow-ups, insights, stats | Reminders and numbers | `followups.rs`, `insights.rs` | Database | Yes | feature-smoke | – | – |
| Form audits | Nightly check of live forms | `routes/canary.rs`, `worker/readiness.mjs` | Worker | Yes | reliability-e2e, live run | 1 page per company; results vary by run | More samples, history |
| Admin | Metrics, crawl, SMTP check | `routes/admin.rs`, `discovery.rs` | `ADMIN_TOKEN` | Yes | api-smoke | Off: token not set. One shared token | Admin accounts |
| Web app | The site | `src/` | API | Yes | Build, Playwright pass | No unit tests; one false notice | Component tests |

## Duplicates, unused code and inconsistencies

| Finding | Where | Kind |
|---|---|---|
| Match score written twice | `server/src/matching.rs`, `src/lib/matching.ts` (signed-out demo) | Duplicate, kept in step by hand |
| `memory::get` never used | `server/src/memory.rs:145` | Dead code (compiler warning) |
| Header comments say nothing is submitted | `server/src/ats.rs` and the application code | Out of date |
| Notice says automated submission isn't live | `src/pages/Applications.tsx:98` | Out of date, shown to users |
| Match weights differ from the code | `docs/REFERENCE.md` | Out of date |
| SMTP and AI variable names differ | `.env` against `server/src/config.rs` | Inconsistent; turns email off |

No unused frontend file was found.
