# Apply Anywhere

A candidate pastes a job link from any site. MATRIX reads the job, keeps it as the candidate's own, and applies with the same agent, approval steps and cloud browser as for catalog jobs. Written 22 December 2026. Every result below names the run it came from.

## How it works

```
paste link ─► parse_link (no network) ─► DNS check ─► job_intakes row (extracting) ─► 202
                 refuse: scheme, port,         refuse: every address     background read, 60 s cap:
                 userinfo, private IP,         private                   board API or page
                 internal name
                                                                           │
             ready ◄── store as jobs row (verification 'external', owner_id = candidate)
             needs_details ◄── page too thin: the candidate types title and company
             failed ◄── error code: unsafe_url, robots, not_html, too_large, not_found, not_a_job, …
                                                                           │
"Prepare my application" ─► applications::prepare ─► agent::start_run (page channel) ─► the existing engine
```

The last step adds no new engine. From "Prepare my application" on, a pasted job follows the same path as a catalog job: package check, approval of the answers, cloud browser fill, approval of the filled form, one Submit, evidence check (`routes/agent.rs`, `routes/worker.rs`, `submissions.rs`).

| Part | File |
|---|---|
| Link rules, board detection, page reading | `server/src/apply_anywhere.rs` |
| Endpoints, storage, employer matching, duplicates | `server/src/routes/apply_anywhere.rs` |
| Board readers (one posting each) | `server/src/crawler/sources.rs` (`*_posting`) |
| Fetching: public addresses only, redirect checks, size cap, robots.txt | `server/src/crawler/fetch.rs` |
| Schema | `server/migrations/0032_apply_anywhere.sql` |
| UI | `src/pages/ApplyAnywhere.tsx`, sidebar "Apply Anywhere", link from Discover Jobs |
| End-to-end test | `scripts/apply-anywhere-e2e.mjs` |

### Endpoints

| Method | Path | Does |
|---|---|---|
| POST | `/api/me/apply-anywhere` | Add a link. 400 if unsafe or invalid, 200 if already added, 202 when reading starts. 30 links a day, 3 reading at once |
| GET | `/api/me/apply-anywhere` | The candidate's links |
| GET | `/api/me/apply-anywhere/{id}` | One link: status, job, employer, match, duplicates, application |
| POST | `/{id}/retry` | Read again (not for unsafe links; 5 tries) |
| POST | `/{id}/details` | The candidate's own title, company, location, description |
| POST | `/{id}/apply` | Prepare the application and start the agent |
| DELETE | `/{id}` | Forget the link; a job with an application stays |
| GET | `/api/me/external-jobs` | The candidate's own jobs and employers, for the web app |

### Data rules

- A pasted job is a `jobs` row with `verification = 'external'` and `owner_id` set (a check constraint keeps the two together). The catalog, matches, alerts, statistics, contacts, Telegram and the crawler all filter on `owner_id IS NULL`. A job only its owner can see can't leak through them.
- Endpoints that take a job id (prepare an application, save, hide) accept the catalog or the caller's own jobs only. The public salary line accepts catalog jobs only.
- An employer is reused when the link is on a known job board account, or when a known company's site hosts the page and the page doesn't name another employer. A known company with the same name is also reused. Otherwise MATRIX makes the candidate's own employer record (`companies.owner_id`).
- A catalog job with the same board id or URL is reused instead of copied ("fromCatalog").
- Pasted jobs never use the email channel: MATRIX doesn't hold a checked careers address for them.
- No AI reads the page. Fields come from the board's API or the page's schema.org data. When neither is there, the candidate confirms the details. A guessed heading is shown as a suggestion, never stored as the job.

## What it can read

"Reads" was tested on fixtures shaped like each board's public API. **No live board API was called in this work.**

| Source | How | Confidence | Employer from | Tested |
|---|---|---|---|---|
| Greenhouse (`boards.greenhouse.io`, `job-boards…`, `?gh_jid=` embeds) | Board API | high | Board name | Unit test (fixture) |
| Lever (`jobs.lever.co`, EU) | Postings API | high | Board, else the link | Unit test (fixture) |
| Ashby | Job board API | high | Board, else the link | Unit test (fixture) |
| Workable | Widget API | high | Account name | Unit test (fixture) |
| SmartRecruiters | Postings API | high | Company in the posting | Unit test (fixture) |
| Workday | CXS job API | high | Hiring organisation | Unit test (fixture) |
| Any page with schema.org `JobPosting` | JSON-LD | medium | `hiringOrganization`, else `og:site_name` | **End to end** (fixture site) |
| Any other job page | Heading and text as a suggestion | candidate confirms | The candidate | **End to end** (fixture site) |
| A page listing several jobs | Refused (`not_a_job`) | — | — | **End to end** |

Applying after reading uses the existing cloud browser. Its reach per ATS is in `ATS_SUPPORT_MATRIX.md` and has not changed: no ATS has a confirmed real submission. Workday, iCIMS and AIS Careers need the candidate's own account, and the page says so.

## Safety

| Threat | Defence | Tested |
|---|---|---|
| Link to localhost, private, link-local, metadata, IPv6 loopback, 6to4/Teredo-wrapped addresses | Refused before storing (`parse_link`), refused again at DNS (`check_resolves`), and the fetcher connects only to the address it checked (no DNS rebinding) | e2e 10 refusals; unit tests |
| Redirect from a public page to a private one | Each redirect hop rechecked; 5 hops at most | e2e (metadata, localhost) |
| Internal names (`db`, `*.internal`, `*.local`) | Refused | e2e, unit tests |
| Non-web schemes, credentials in the link, odd ports | Refused | e2e |
| Huge or non-HTML responses | 6 MB cap; HTML only | e2e (7 MB page, JSON) |
| Sites that forbid robots | robots.txt honoured; the candidate may type the details | e2e (page never fetched) |
| Another candidate's link or job | 404 on every endpoint; their jobs are never listed or scored | e2e |
| Hangs | 60 s per read; a read stuck for 3 minutes is marked failed | Code |
| Abuse | 30 links a day, 3 at once, audit log entries | Code |
| Test-only allow-list | `INTAKE_ALLOW_HOSTS` (like `WORKER_ALLOW_HOSTS`); `docker-compose.prod.yml` sets it empty | Code, checklist |

## Test results (22 December 2026)

Stacks run on this machine with Docker (API, PostgreSQL 17, the Playwright worker). Fixture sites and mock servers only.

| Suite | Result | Note |
|---|---|---|
| Rust unit tests | 194 passed, 0 failed | Baseline before this work: 177 |
| Web build and typecheck | Pass | |
| Form filler fixtures | 0 failed | |
| Apply Anywhere e2e (new) | **76 passed, 0 failed** | Fresh stack; also 72/72 on a stack shared with the other suites |
| API smoke | 101/101 | |
| Cloud browser e2e | 90/90 | 4 of 5 runs. One run failed "private address refused": the run had reached `handoff`, but the refusal step wasn't there yet when the test read it. That code is unchanged here. Two reruns on fresh stacks passed |
| AI email drafts e2e | 35/35 | |
| Limits e2e | 20/20 | |
| Feature smoke (mock Groq) | 131/131 | |
| Egress security | 114/114 | |
| ATS regression | 186/186 | |
| Reliability e2e | 67/68 | **Same on `main`** (check "each row: … proof"). On a fresh stack it can also stop at "sign-in" when the readiness audit runs first; `main` does the same |
| Extension e2e | Stops after sign-up | **Same on `main`**: Node 24 refuses the test's own resume upload (`RequestContentLengthMismatchError`) |
| Migrations | 32 apply in order to an empty database | |

What the Apply Anywhere e2e proves, on a fixture employer: a JSON-LD job page becomes the candidate's own job. Nothing is sent before two approvals. The browser opens the pasted page, clicks Apply, fills the form and attaches the resume. The company receives exactly one application carrying the candidate's details. It is marked confirmed only with the company's own words, and the link shows that. A Submit the page doesn't confirm stays "Submitted, not confirmed" and is never pressed again.

## Known gaps

| Priority | Gap |
|---|---|
| P0 | No application, from a pasted link or the catalog, has been confirmed received by a real employer. |
| P1 | The board API readers have not been called against live boards (fixtures only). Their robots.txt rules for the API hosts are unknown. |
| P1 | "Not confirmed" covers two cases with one status (`submitted_unverified`): the page didn't confirm, and the browser was lost after Submit. Only `failure_reason` tells them apart. |
| P1 | CI on GitHub doesn't run worker stacks, so this e2e runs only through `scripts/test-all.sh`. |
| P2 | Pages that need JavaScript to show the job (no JSON-LD in the HTML) fall back to the candidate's details. |
| P2 | Duplicate detection compares employer name and title only. |
| P2 | Pasted jobs get no market salary line (the endpoint is public, so it serves catalog jobs only). |
