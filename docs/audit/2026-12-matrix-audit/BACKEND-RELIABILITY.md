# Backend reliability

| Test | Result |
|---|---|
| `cargo test --locked` | 148 passed, 0 failed |
| API smoke test, clean stack | 101 / 101 |
| Feature test, AI mocked | 131 / 131 |
| API restarted | Sessions survive |
| Database stopped, then started | Errors after 7.9 s; normal 0.5 s after it returns |
| API killed while preparing a run (simulated) | **Run stays stuck** |
| Live crawl 1 / crawl 2 | 34 of 38 / 38 of 38 sources read |

## Background jobs

There is no Celery and no Redis. Jobs run inside the API process.

| Job | If the API dies | If two APIs run |
|---|---|---|
| Crawler, every 6 h | Starts again later | Would run twice |
| Preparing a run | **Stuck until cancelled** | Safe |
| Filling and submitting | Safe: leased in the database, 3 attempts | Safe |
| Telegram polling | Resumes | Would conflict |
| Daily clean-up and reminders | Runs later | May run twice |

The "two APIs" column comes from reading the code. It was not tested.

## Findings

| Severity | Finding | Action |
|---|---|---|
| Medium | Runs stuck in "Preparing" (MX-12) | Give preparation a lease and a sweeper |
| Medium | One network error on robots.txt skips that company until the next crawl. Three companies were lost this way in crawl 1 (MX-23) | Retry twice before giving up |
| Medium | Nothing alerts you when a job fails | Send errors and failed crawls to one place |
| Low | `POST /api/admin/crawl` stays open for the whole crawl, 12 minutes measured (MX-29) | Return at once, report progress |
| Low | Database-down requests wait 7.9 s | Shorten the wait |

About 160 lines use `unwrap` or `expect`, tests included. None caused a crash in these tests.
