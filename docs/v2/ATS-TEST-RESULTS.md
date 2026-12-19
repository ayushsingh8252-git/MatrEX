# ATS test results

Run with `bash scripts/test-all.sh`: every suite in one pass, 19 December 2026.
Nothing reached a real employer, AI provider or mail server: worker suites
run with `--network none`, stacks use mock AI/SMTP/Telegram, crawling is off,
and the nightly check of real forms is deferred. The runner's own isolation
check confirms it (no crawl lines, no readiness checks of real forms).

**These are fixture and mock results. They are not live employer
performance, and no live ATS level is raised by them.**

## All suites

| Suite | What it covers | Result |
|---|---|---|
| Rust unit tests | API logic, state machine, analytics, qualification, fact check, SMTP | 175 passed, 0 failed |
| Web build and typecheck | React app incl. the pipeline-state chip | pass |
| Form filler fixtures | `fill.js` on 13 form fixtures, incl. other-person fields | 0 failed, 0 known gaps |
| Browser egress security | SSRF, private addresses, DNS rebinding, redirects, WebSockets | 114 passed, 0 failed |
| ATS regression (vendor mocks) | adapters, detection, state machine, every vendor mock, multi-step, shadow DOM | 172 passed, 0 failed |
| API smoke | every public endpoint on a clean stack | 101/101 |
| Cloud browser end to end | fill, approval gate, submit once, robot check, iframe, cancel, private address, Telegram | 90/90 |
| AI email drafts end to end | drafting, fact check, approval, sending | 35/35 |
| Extension end to end | extension fill and AI label mapping | 45/45 |
| Limits end to end | daily limits and quotas | 20/20 |
| Reliability end to end | sign-in walls, unconfirmed submissions, duplicates, crashes and lost leases, readiness gate, nightly audit, SMTP checks | 61/61 (see note) |
| Feature smoke | every feature once, with mock Groq | 131 passed, 0 failed |
| Isolation | no crawl, no readiness check of real forms | pass: 0 crawl lines, 0 readiness checks of real forms |

**Note on the reliability suite.** In the one-pass run it stopped at 7/8 of
its first sections. The API log shows a 20-minute gap with no lines at all,
not even the 5-second Telegram poll: the PC went to sleep and Docker paused.
A second fresh run showed the same gap. A third fresh run, with Windows kept
awake, passed 61/61. Its nightly check touched only the suite's own fixture
companies (10 `e2e-rel-*` targets), and nothing was crawled.

## Per vendor (ATS regression)

Field accuracy counts known fields whose value after filling is exactly
right. That includes fields that must stay empty (a date of birth MATRIX
mustn't guess, an emergency contact's phone, self-identification without a
saved answer).

| Vendor | Mock source | Known fields right | Resume upload verified | Multi-step | Mock Submit → confirmed | Other cases tested |
|---|---|---:|---:|---|---|---|
| Keka | 4 tenants, trimmed from live pages | 20/20 (100 %) | 4/4 | n/a | yes, and a wrong picture code is a refusal | upload refused by the site, consent asked then given once, parser overwrite |
| Company site | WPForms page, trimmed from live | 3/3 (100 %) | 1/1 | n/a | yes | CF7, select2, Choices.js, robot check, two forms on one page, Google sign-in, apply-by-email |
| Workable | Civica, trimmed from live | 5/5 (100 %) | 1/1 | n/a | not tested | drawn radios, consent as a radio, off-list answer never forced, UK right-to-work not answered from India's |
| Lever | shaped mock | 7/7 (100 %) | 1/1 | n/a | yes (/thanks) | a custom question without a saved answer stays empty and is asked |
| Greenhouse | shaped mock | 7/7 (100 %) | 1/1 | n/a | yes (/confirmation) | a missing required phone → ANSWER_REQUIRED; emergency phone left empty |
| Ashby | shaped mock | 5/5 (100 %) | 1/1 | n/a | yes (thank-you in place) | a drawn combobox list |
| SmartRecruiters | shaped mock, web components | 7/7 (100 %) | 1/1 | 1/1 client-side flow completed; 1/1 saving flow stopped, as designed | yes | Next not pressed without the adapter's permission |
| Workday | shaped mock | nothing typed (assisted) | — | — | — | recognised by markup |
| iCIMS | shaped mock in an iframe | nothing typed (assisted) | — | — | — | recognised by the iframe; sign-in seen |

Totals across the vendor mocks: **54/54 known fields right**, **10/10
resume uploads verified**, **1/1 client-side multi-step flow completed**,
and **1/1 step that would send answers before approval stopped**, with the
site receiving nothing.

These percentages come from small, fixed fixtures (sample sizes as shown).
They show the code handles these shapes. They are not field accuracy on real
employers' forms. Production field correctness is not observable (nothing
records whether a value was right), so `knownFieldCorrectness` is null in
`/api/admin/ats-analytics`.

## Gaps found and fixed by these tests

- **Greenhouse "Location (City)"** was not filled (6/7 before). The location rule
  now accepts `location (city)`: 7/7.
- **A later step's resume box** made step 1 look incomplete (`resume_missing`),
  so Next was never pressed. File boxes inside a hidden part of the form are
  not asked for yet.
- **Step buttons as Submit**: a `<button type=submit>Next</button>` could have
  been taken for Submit. Next, Continue, Back and Previous are never Submit now.

## Mutation check

Turning off the write guard in `advanceStep` (letting the step's POST
through) makes 2 checks fail: the run isn't stopped, and the mock employer
receives the step's answers. With the guard, both pass.

## Crashes, retries and duplicates

Covered by the reliability suite (61/61): a browser lost after Submit
leaves the submission `submitted_unverified` (never retried); a lost lease
before Submit is retried up to 3 times; a second submission of the same
application is refused (`submissions_one_live`); orphaned runs are resumed at
most twice by the sweeper, then ended.

## Not tested

- No real employer form was opened and nothing was submitted to a real
  employer in this phase. That needs the candidate's supervised approval.
- Closed shadow roots; Workday and iCIMS beyond detection; Greenhouse
  education repeaters.
