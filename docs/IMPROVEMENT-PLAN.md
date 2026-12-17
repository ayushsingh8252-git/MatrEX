# Matching and auto-apply: improvement plan and progress

Where matching and the application agent really stand, what each phase
fixes, and the numbers that prove it. Each phase is pushed to `main` when its
checks pass.

## How we measure

| What | How | Command |
|---|---|---|
| Match quality | Top-10 quality for 8 sample candidates against a hand-tagged snapshot of 210 live jobs (`server/eval/`). 100% means each top 10 is as good as the catalog allows. The test fails below `floor`. | `cargo test match_quality -- --nocapture` |
| Form filling | The filler run against saved apply-form patterns (`scripts/fixtures/forms/`). Known gaps are listed, not failed. | `node scripts/fill-fixtures.mjs` |
| Live outcomes | `GET /api/admin/metrics`: `browser.outcomesByAts` (fill started, submitted, handoff reason, per applicant-tracking system) and `browser.filledFormsByAts`. | `curl -H "x-admin-token: …" https://…/api/admin/metrics` |

The gold set is a seed: tags were assigned by reading each listing, not from
real outcomes. Once candidates save, apply and hear back, those signals should
replace it.

## Baseline (2026-12-09)

- **Match quality: 49.8%**, with 35 irrelevant jobs across the eight top 10s.
  The worst cases: QA engineer 25%, recruiter 23.5%.
- **Form filling: 5 known gaps** in 4 fixtures (consent checkboxes, date
  fields, custom dropdowns, and total experience written into a per-skill
  question).
- Live catalog: 15% of jobs have no skills, 34% only 1–2, 30% no experience.
  Company-page boilerplate leaks into jobs (one company's sales jobs list
  PHP/MySQL and "6–30 years"). "Networking" and "LLMs" tag sales and HR roles.

## Phases

### Phase 0: measure, and fix the skill mismatch ✅
- Gold set and quality test for the match score; floor 49%.
- Form-filler fixture harness.
- Admin metrics: cloud-browser outcomes and filled forms per ATS.
- Skills are stored in canonical spelling (web and Telegram), so "ReactJS"
  and "React" are one skill everywhere.
- The match score now counts resume skills too, the same set the agent's
  drafts may name. Before, a web candidate's resume skills could appear in
  drafts but not count in scores or alerts.
- The agent's "skills you have" compares by canonical key, as the score
  does.

### Phase 1: deterministic matching fixes ✅ (49.8% → 69.5%)
- New score: relevance 65 (weighted skills plus the kind of role in the
  title), experience 20, location 15. Common skills (Git, Agile, Excel…)
  weigh less, and one listed skill can't give full marks.
- Role concepts: "Talent Acquisition", "Recruiter" and "Recruitment" are one
  kind of role; related kinds (frontend and fullstack) get partial credit.
- Scaled down: on-site job in a city not chosen (×0.55), a title two or more
  seniority levels away (×0.6), a job outside the candidate's field (×0.6).
- A title saying intern/fresher outranks a range read off the page.
- The current city and current role count alongside the preferred ones.
- Crawler: skills and experience shared by nearly all of a company's
  listings for different kinds of job are dropped (they came from the
  company's page, not the role). Listings are updated on the next crawl.
- Skill terms: bare "networking" no longer counts (it means meeting people
  in sales listings); "react to…" and "spark creativity" don't count.
- Floor raised to 68%. Alerts (score ≥ 70) on the gold set: 20 good, 22 ok,
  1 bad job.
- `src/lib/matching.ts` (signed-out demo) follows the same score.

What is still weak: the gold set is small (8 profiles), and some profiles are
limited by the catalog itself (few QA jobs in Vadodara, few fresher Java
roles), not by the score.

### Phase 2: form filling ✅ (5 known gaps → 0)
- Consent checkboxes: a required privacy, terms or data-processing box is
  ticked, shown as "Ticked …" and named in the approval message. A box that
  states a fact ("I am authorised to work in India") or signs the candidate
  up (job alerts, newsletters, talent pools) is never ticked; a required one
  is reported for the candidate.
- Total experience is no longer written into a per-skill question ("Years of
  experience with React?"); that question is reported instead.
- Date fields are never guessed; a required one is reported.
- Custom dropdowns (`role="combobox"`): opened, the matching option picked,
  and checked to have taken; otherwise reported.
- The cloud browser finds forms embedded in an iframe and fills, checks for
  captchas, submits and reads the confirmation inside that frame.
- The cloud browser asks the AI about labels no rule knows, as the extension
  does (`POST /api/worker/runs/{id}/labels`, only with consent). The fill
  task's answer is kept on the run, so the submit task fills exactly the form
  the candidate approved. Shared with the extension (`label_map`).
- Checks: `node scripts/fill-fixtures.mjs` (24 checks, 5 fixtures, including a
  working custom dropdown and safety cases), and `scripts/browser-e2e.mjs`
  gains an iframe-embedded form with a required consent box.

### Phase 3: related skills and candidate feedback ✅ (69.5% → 70.5%; 85.5% after feedback)
- Implied skills count: MySQL means SQL, Next.js means React, Django means
  Python, Selenium means test automation (41 pairs in `skills.rs`).
- Close alternatives count for half and stay listed as missing: Angular for
  React, PostgreSQL for MySQL, AWS for Azure (15 groups).
- **Not interested**: a button on each job card hides the job
  (`PUT/DELETE /api/me/hidden/{jobId}`, table `hidden_jobs`). Hidden jobs leave
  the job list ("Show N hidden" brings them back), the assistant's picks and
  alerts, and are included in the data export.
- The score learns from what the candidate does. Kinds of role in saved or
  applied jobs count as role fit (0.6); kinds found only in hidden jobs are
  scaled down (×0.7). A candidate with no stated role now gets role fit from
  saved jobs alone.
- Scores refresh after each save or hide; the signed-out demo score uses the
  same skill relations.
- Gold set, with feedback simulated (each candidate hides up to three bad
  jobs from their top 10 and saves the best good one): 76.9% from hiding
  alone, **85.5%** when the score also learns from it. The test fails if
  learning ever does worse than hiding alone. Alerts: 20 good, 23 ok, 1 bad.

Honest limits: the simulation is optimistic (real candidates hide fewer jobs,
and not always the bad ones). Learning is by kind of role, not by employer or
salary. There are no embeddings yet; with 210 jobs the role and skill
dictionaries do better and stay explainable. Embeddings become worth it when
the catalog grows past what dictionaries can cover.

### Phase 4: lasting ✅
**Nightly form check (canary).** Once a day, when it has no candidate work,
the cloud browser opens one live apply form per applicant-tracking system
and per company site (up to 12). It runs the filler in a new dry-run mode
with a made-up profile: it works out what it would fill, but types, ticks,
attaches and submits nothing, so a check leaves no trace on the company's
site. Each result is stored (`form_canaries`) and compared with the last
one for that form. These raise an alert (log warning, `canary` in admin
metrics, and Telegram when `CANARY_ALERT_CHAT_ID` is set):
- the form stopped opening;
- half its fields are gone;
- two fewer fields to fill;
- a new required question the filler can't answer;
- a new "I'm not a robot" check.

A form that stays broken is reported once, and one that recovers is quiet.
Settings: `CANARY_HOURS` (24; 0 turns the check off).

*Since 2026-12-16 this is the readiness audit, described in
[REFERENCE.md](REFERENCE.md): it checks every company, and really fills the
form with the browser's network cut, instead of working out what it would fill.*

Checks:
- `fill-fixtures.mjs` now proves that a dry run changes nothing on every
  fixture and still finds every field a real fill fills.
- Unit tests cover the regression rules.
- On a local stack the worker checked a fixture form (8 of 13 fields, nothing
  posted to the site). It raised the alert when the form was taken away and
  stayed quiet when it came back.

**Career-page coverage.**
- Ashby job boards are a supported source (Sophos moved from manual).
- Admin metrics gain `sources`: automated and manual counts, companies with
  open jobs, and lists of sources that fail, haven't succeeded in two crawl
  intervals, or find nothing. A source that breaks is visible the same day.
- Live today: 37 automated sources, none failing; 4 find nothing (Cybage, MRI
  Software, Narola Infotech, Zealous System). Each is either truly without
  Gujarat openings or a pattern to recheck.

What remains manual (67), and what it would take:

| Reason | Companies | What it needs |
|---|---|---|
| No listings in the page HTML | 50 | Most post jobs on LinkedIn or Naukri only. Each needs its careers page checked by hand, then a `links` pattern where one exists. |
| Site refuses automated requests | 4 | Nothing: robots.txt and refusals are respected. |
| Listings drawn by a script | 4 | Find the JSON the script loads; a `links` or new adapter. |
| Other job boards (Zoho Recruit, FosterClub, others) | 4 | One adapter per board. Zoho Recruit is the most common. |
| General application form only | 2 | Nothing to list. |
| Other | 3 | Recheck by hand. |

Scope decision for you: Sophos's 17 Indian openings are all remote, and the
crawler keeps only Gujarat cities. Counting "remote, India" jobs as in scope
would add them (and similar ones elsewhere), but widens what MATRIX shows.

## Where things stand

| | Baseline | Now | Realistic ceiling |
|---|---|---|---|
| Match quality (gold set, top 10) | 49.8% | 70.5%; 85.5% with feedback (simulated) | ~75% cold, higher with real feedback |
| Form filler known gaps | 5 | 0 (24 checks, plus dry-run checks on 5 fixtures) | the next gaps come from the canary |
| Form changes noticed | when a candidate's run fails | within a day (canary) | |
| Automated career sources | 37 | 38 | ~45–50 without LinkedIn/Naukri |

Auto-apply success can't be measured honestly yet: production has sent one
application. The admin metrics (`browser.outcomesByAts`, `canary`) are what
to watch as use grows.
