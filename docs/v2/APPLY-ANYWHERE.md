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

Two kinds of evidence: fixture unit tests, and **live checks on 22 December 2026**: 63 links to real, public job pages on 15 platforms were pasted into a local MATRIX, read only, with nothing prepared or submitted (details: `ATS-COMPATIBILITY-REPORT.md`). Live results describe those pages on that day, not every employer on that board.

| Source | How | Confidence | Employer from | Unit test | Live (22 Dec 2026, after fixes) |
|---|---|---|---|---|---|
| Greenhouse (`boards.greenhouse.io`, `job-boards…`, `?gh_jid=` embeds) | Board API; the office is the place when the location only says "Hybrid"/"Remote" | high | Board name | Fixture | 6/6 read (GitLab, Cloudflare, Figma) |
| Lever (`jobs.lever.co`, EU) | Postings API | high | Board, else the link | Fixture | 4/4 read (Palantir, Zoox, Allata) |
| Ashby | Job board API | high | Board, else the link | Fixture | 6/6 read (Sophos, Ramp, Notion) |
| Workable (full and short `apply.workable.com/j/…` links) | Widget API; short links follow the redirect | high | Account name | Fixture | 5/5 read (Hugging Face, Blueground, Civica) |
| SmartRecruiters | API refused by its robots.txt; the job page's schema.org microdata | medium | `hiringOrganization` | Fixture | 4/4 read (Ubisoft, Bosch) |
| Workday | CXS job API; a legal-entity code ("2100 NVIDIA USA") is not the employer | high | Hiring organisation, else the site | Fixture | 6/6 read (Mastercard, NVIDIA) |
| Keka (`{tenant}.keka.com/careers/jobdetails/{id}`) | The careers page's public job list | high | MATRIX's own company for that tenant, else the link | Fixture | 4/4 read (Aubergine, Ecosmob, Matrix Comsec, Atyantik); before: asked for details |
| Recruitee (`{company}.recruitee.com/o/…`, and employers' own domains that load it) | Offers API | high | The offer | Fixture | 4/4 read (bunq, Channable); before: bunq asked for details |
| Page with schema.org `JobPosting` (JSON-LD or microdata): Breezy, JazzHR, Teamtailor, Jobvite, SAP's site | Page data; a country or applicant location when no town is given | medium | `hiringOrganization`, else `og:site_name`; a careers-site name is cut ("SAP Careers" → SAP) | Fixture, e2e | Teamtailor 4/4, SAP 3/3, Breezy 2/2 open, JazzHR 2/3, Jobvite 2/2 open |
| Any other page | Heading as a suggestion | candidate confirms | The candidate | e2e | JazzHR (IPinfo, no job data on the page): asked for details, title suggested |
| iCIMS | — | — | — | — | Not reachable from the test network (no DNS answer); not tested |

Closed postings (Breezy 404, JazzHR 410, a Jobvite redirect, two SAP links redirected to the listing) are refused as not found or not a job, never read as something else. Pasting the same link twice gives the same job (checked on the first link of each platform that read, 13 of 13).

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

## Test results

Latest full run: the ATS compatibility work, 22 December 2026 (`ATS-COMPATIBILITY-REPORT.md`, section E), on branch `ats-compat`, including this one's e2e (`apply-anywhere-e2e.mjs`). Before it, the post-merge audit (`PRODUCTION-READINESS-AUDIT.md`, section E).

## Known gaps

| Priority | Gap |
|---|---|
| P0 | No application, from a pasted link or the catalog, has been confirmed received by a real employer. |
| P1 | Live reading was checked by hand on 22 December (63 links). Board APIs and page markup change without notice; nothing re-checks them on a schedule. |
| P2 | Pages that need JavaScript to show the job and have no known board behind them fall back to the candidate's details. |
| P3 | Salaries are never stored: the job record holds Indian lakhs a year only, so foreign pay can't be kept without conversion. |
| Fixed | "Recruitment", French "vue" and the employer's own name as job skills; Keka and Recruitee read (ATS audit). |
| P2 | Duplicate detection compares employer name and title only. |
| P2 | Pasted jobs get no market salary line (the endpoint is public, so it serves catalog jobs only). |
| Fixed | "Not confirmed" and "can't tell whether it was sent" are now separate outcomes (`submissions.outcome`, migration 0033). |
| Fixed | CI runs this e2e and the cloud browser e2e on every push (`e2e` job). |
