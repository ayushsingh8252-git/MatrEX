# Technical debt

Ordered by what it costs the project. Effort is for one developer who knows the code.

| # | Debt | Cost today | Fix | Effort |
|---|---|---|---|---|
| 1 | 34 modified and 10 untracked paths are not committed, including the submission code and migration 0028 | One disk failure loses them; production cannot run this version | Review and commit in parts | 1 day |
| 2 | No CI | The suites run only when someone remembers | Run build, cargo test, fixtures and one e2e suite on every push | 1–2 days |
| 3 | `routes/agent.rs` is 2,058 lines; `telegram/onboarding.rs` 1,256; `routes/worker.rs` 1,128 | Approval and sending logic is hard to review | Move drafting, email sending and state changes out, with the tests unchanged | 3–4 days |
| 4 | Vendor rules live in four files | Adding an ATS touches all four | An adapter interface (see V2) | 1–2 weeks |
| 5 | Fact checking is word lists and substring matches | Invented claims pass | Structured check against profile fields | 3–5 days |
| 6 | Match score exists in Rust and TypeScript | They can drift | Serve demo scores from the API | 1 day |
| 7 | Tests depend on machine state: a used database fails api-smoke; the form audit races reliability-e2e | False failures | Each suite creates and removes its own stack | 1–2 days |
| 8 | Three outdated expectations in `ai-live-e2e.mjs` | The suite always fails | Use `corrected-tests/ai-live-e2e.corrected.mjs` (28/28) | 1 hour |
| 9 | Comments and docs that no longer match the code | Misleads readers | Correct them | 2 hours |
| 10 | 23 SQL statements built with `format!` | Safe today (only constants inserted, from the ones read), easy to get wrong later | Review rule, or a query builder | Ongoing |
| 11 | No frontend unit tests | Screen logic is checked only end to end | Start with the run page and the tracker | 2–3 days |

There are no TODO or FIXME markers, and the compiler gives one warning.
