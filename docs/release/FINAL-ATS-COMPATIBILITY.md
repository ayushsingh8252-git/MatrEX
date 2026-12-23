# Final ATS compatibility: MATRIX `final-release`, 23 December 2026

**Verdict: limited ATS support.** (Updated by the 23 December beta-hardening pass: 22 live postings re-probed read-only on 11 platforms, 0 submitted; FX-25 and FX-30 fixed; Keka unverified since.) MATRIX reads job postings from 13 platforms and reaches and fills live application forms on 9. It stops, visibly, at every sign-in, bot check, consent step and employer-specific question. **No application has been submitted to a real employer on any platform**, so no platform is production-supported and every "submission" cell below is mock-only.

This document updates `docs/v2/ATS-COMPATIBILITY-REPORT.md` (22 December), whose method, labels and per-vendor detail still apply. Rows for platforms not re-probed in this pass are carried forward from that report and say so.

## 1. How this was tested

| Kind | What | Where it runs | Sends anything? |
|---|---|---|---|
| **Deterministic (CI)** | `scripts/ats-regression.mjs`: 227 checks against vendor-shaped fixtures in `scripts/fixtures/ats/`, many cut from live markup; `scripts/fill-fixtures.mjs`; `scripts/egress-e2e.mjs` | Worker image, `--network none` | No: a local server plays every employer |
| **Live, read-only (not CI)** | `scripts/live-ats-probe.mjs` against public postings. Opens the page through the egress proxy, follows Apply, reads the form, **cuts the browser's network**, only then fills it with a synthetic profile (`example.com`) and a dummy PDF. Never presses Submit. | Worker image, real network | No. 0 submitted in every run |
| **Live markup reads** | One-off read-only scripts that print a page's markup outline (to build fixtures from the real thing). Type nothing, click at most Apply. | Worker image | No |

Evidence: `docs/release/evidence/live/` — per-posting JSON (`<run>-NN-<vendor>.json`), and run summaries (`rel-`, `open-`, `jv2-`, `rc2-`, `fx21-`, `gla-`, `gla2-`, `oth-summary.json`). The before/after screenshots (112 files, 18 MB) are kept in the working copy, not committed. Targets: `targets.json`, `targets-open.json`, `targets-jobvite.json`, `targets-recruitee.json`, `targets-fx21.json`, `targets-gla.json` (3 Greenhouse, 3 Lever, 3 Ashby), `targets-other.json` (13 postings on 8 more platforms, found on their public boards and in the crawl). Runs dated 22 December 2026 (UTC), and `gla`, `gla2` and `oth` on 23 December.

Labels (from the 22 December report): **VERIFIED** worked on every live page that could work · **PARTIALLY VERIFIED** worked live, not completely · **FIXTURE TESTED** only against saved or mock pages · **NOT TESTED** · **BLOCKED** stopped by the site (bot check, sign-in, network), nothing bypassed · **UNSUPPORTED** MATRIX deliberately hands it to the candidate.

## 2. Compatibility matrix

| ATS | Job extraction | Form detection | Field filling | Resume upload | Multi-step | Submission | Overall | Evidence |
|---|---|---|---|---|---|---|---|---|
| **Greenhouse** | VERIFIED (6/6) | **VERIFIED (4/4; 3/3 on 23 Dec)** | **PARTIALLY VERIFIED: 0/3 ready on 23 Dec (employer questions); two yes/no questions wrongly filled on GitLab's form, fixed (FX-25) and re-probed** | PARTIALLY VERIFIED (23 Dec: 1–2 of 3 "in the form's file box", the rest "given, not confirmed", varying between runs) | NOT TESTED (single page) | FIXTURE TESTED | **Partially supported** | 22 Dec report; `gla-01..03`, `gla2-01..03` |
| **Lever** | VERIFIED (4/4) | **VERIFIED (3/3; 3/3 on 23 Dec)** | **PARTIALLY VERIFIED: 0/3 ready on 23 Dec (5–7 employer questions each); the location autocomplete's answer unproven offline** | PARTIALLY VERIFIED (23 Dec: given, not confirmed 3/3) | NOT TESTED (single page) | FIXTURE TESTED | **Partially supported** | 22 Dec report; `gla-04..06`, `gla2-04..06` |
| **Ashby** | VERIFIED (6/6) | **VERIFIED (3/3; 3/3 on 23 Dec)** | **PARTIALLY VERIFIED: 3/3 ready on 23 Dec, twice** (2/3 complete on 22 Dec) | **PARTIALLY VERIFIED (23 Dec: 3/3 "in the form's file box", twice)** | NOT TESTED (single page) | FIXTURE TESTED | **Partially supported** | 22 Dec report; `gla-07..09`, `gla2-07..09` |
| Workable | VERIFIED (5/5) | VERIFIED (3/3; **2/2 on 23 Dec**) | PARTIALLY VERIFIED (23 Dec: 6 filled each; employer questions and consent left) | PARTIALLY VERIFIED (23 Dec: given, not confirmed) | NOT TESTED | NOT TESTED | **Partially supported** | 22 Dec report; `oth-01/02` |
| **Keka** | VERIFIED (4/4) | VERIFIED (4/4 on 22 Dec); **0/2 on 23 Dec: the job page loaded without its styles and scripts in the cloud browser, and Apply opened nothing ("no form"). Not diagnosed: the egress proxy allows every host the page uses** | PARTIALLY VERIFIED | PARTIALLY VERIFIED | NOT TESTED | NOT TESTED | **Partially supported on 22 Dec; unverified since 23 Dec** (picture code is the candidate's) | 22 Dec report; production nightly check; `oth-03/04` |
| Teamtailor | VERIFIED (4/4) | VERIFIED (3/3; **23 Dec: 1/2**, the other page didn't load within 30 s) | PARTIALLY VERIFIED | PARTIALLY VERIFIED | NOT TESTED | NOT TESTED | **Partially supported** | 22 Dec report |
| Breezy HR | VERIFIED (2/2 open) | VERIFIED (2/2; **2/2 on 23 Dec**, 1 ready) | PARTIALLY VERIFIED (1/2 complete) | PARTIALLY VERIFIED | NOT TESTED | NOT TESTED | **Partially supported** | 22 Dec report |
| JazzHR | PARTIALLY VERIFIED (2/3 open) | VERIFIED (3/3; **2/2 on 23 Dec**, reCAPTCHA on both) | PARTIALLY VERIFIED | PARTIALLY VERIFIED | NOT TESTED | NOT TESTED | **Partially supported** (reCAPTCHA on 3/3 is the candidate's) | 22 Dec report |
| **Recruitee** | VERIFIED (4/4) | **VERIFIED (3/3 open postings this pass, after FX-19; before it, 1 of the 3 probes of open postings missed the form)** | **PARTIALLY VERIFIED**: 1 form ready (5 fields, twice); 2 forms filled with the employer's questions left | **PARTIALLY VERIFIED** (3/3 "in the form's file box") | NOT TESTED | NOT TESTED | **Partially supported** | `rel-09`, `open-08`, `rc2-01/02`; `oth-11` (23 Dec: 20 fields, resume in the file box, employer questions left) |
| **SmartRecruiters** | VERIFIED (4/4 + jobs.sap.com 3/3) | **French Apply fixed: "Postuler" led to the application page 3/3**, then **BLOCKED** by DataDome 3/3 | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | **Blocked** in the cloud browser; candidate-assisted via the extension (not live-tested) | `open-04..06`; 3 expired postings correctly "no form" (`rel-04..06`); `oth-12` (23 Dec): DataDome's "enable JS" page, reported as "no form" until FX-30 |
| **Jobvite** | PARTIALLY VERIFIED (2/2 open; a closed one misnamed) | **Consent step recognised 3/3 live** and handed to the candidate | NOT TESTED (behind the candidate's consent) | NOT TESTED | NOT TESTED | NOT TESTED | **Candidate-assisted** (consent step) | `jv2-01..03`; `oth-13` (23 Dec, consent step again); closed postings `rel-01..03` |
| Workday | VERIFIED (6/6) | BLOCKED (Cloudflare 2/3; 1/3 no form without an account) | UNSUPPORTED (handed over by design; FIXTURE TESTED) | UNSUPPORTED | UNSUPPORTED | UNSUPPORTED | **Candidate-assisted** | 22 Dec report |
| SAP SuccessFactors | PARTIALLY VERIFIED | BLOCKED (Cloudflare 2/2) | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | **Blocked** | 22 Dec report |
| iCIMS | BLOCKED (hosts don't resolve from this network) | BLOCKED | UNSUPPORTED (handed over; FIXTURE TESTED) | UNSUPPORTED | UNSUPPORTED | UNSUPPORTED | **Candidate-assisted** | 22 Dec report |
| **Taleo** | NOT TESTED | **Sign-in recognised 2/2 live** (Apply leads to Taleo's login) | NOT TESTED (behind sign-in) | NOT TESTED | NOT TESTED | NOT TESTED | **Candidate-assisted** (sign-in) | `rel-11`, `rel-12`; `rel-10` was a dead link (FX-20) |
| BambooHR | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | **Not tested** (no public BambooHR posting found; BambooHR's own jobs use Greenhouse) | — |
| Employer's own form | PARTIALLY VERIFIED (JSON-LD pages) | FIXTURE TESTED (12 saved live pages) | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | **Partially supported** | 22 Dec report |

Bold rows changed in this pass. "Partially supported" means: MATRIX reaches the live form, fills what the profile answers, gives the resume, finds Submit, and asks the candidate for everything else. It does not mean an application has been accepted by that ATS.

**Genuinely supported for a supervised beta:** Greenhouse, Lever, Ashby, Workable, Teamtailor, Breezy HR, JazzHR, Recruitee (and Keka, which was unverified on 23 December: re-check it before a student relies on it), with the student approving every submission and answering employer questions, captchas and consent. **Manual assistance always:** Workday, iCIMS, Taleo, SuccessFactors (accounts and bot checks), Jobvite (consent step), SmartRecruiters (bot check), Google Forms (sign-in). **Unknown:** BambooHR.

## 3. Fixed in this pass

Each defect has a fixture that reproduces it and a regression test that fails without the fix (checked by reverting the fix and re-running).

| ID | ATS | Defect | Fix | Regression test | Live re-check |
|---|---|---|---|---|---|
| FX-07 | SmartRecruiters | French "Postuler" not recognised as Apply: "no form" | Localized Apply words (French, German, Spanish, Portuguese, Italian, Dutch) | `smartrecruiters-fr` fixture tests | "Postuler" led to the application page 3/3 (then DataDome) |
| FX-08 | Jobvite | Country / data-consent step before the form reported as "no form" | `consentGate` recognises the step (country select, consent box, Continue; or a heading naming consent with a residence choice and no Continue, as live) and stops with `consent_gate`: CANDIDATE_ASSISTED. Never answered for the candidate | `jobvite-gate`, `jobvite-data-consent` (live markup) | 3/3 open postings: `consent_gate` |
| FX-09 | Recruitee | Apply click timed out under a fixed banner | The button's own click after the clean click times out | `apply-under-banner` | — |
| FX-19 | Recruitee | Apply clicked before the page's script listened: nothing happened, "no form" (1 of the 3 probes of open postings) | When a click opens nothing, changes nothing and shows no new fields, click once more (Apply only opens a form). A working button is clicked once (toggle fixture) | `apply-late`, `apply-late?now` | 2/2 ready, 5 fields |
| FX-20 | any | A job link whose host has no DNS answer reported as "MATRIX's browser doesn't open this address" (a security refusal) | Guard reports why (scheme, internal, unresolved); student told the site has no address and to use the careers page | `egress-e2e` (4 checks), `browser-e2e` dead-link check | `engie.taleo.net`: NXDOMAIN |
| FX-21 | Recruitee (any fieldset form) | The page's own reading named required radio/checkbox questions by their first option ("Yes", "None", a city). The student's normal message already used the filler's question names; the reading is the fallback, and what the nightly check and probe report | Readiness names a group by its legend or group label, only from a box holding that one question | `recruitee-questions` (live markup); reverting the fix reproduces the live list exactly | `fx21-01/02`: the questions by name, 2/2 |
| FX-10 | any | "We sent a code to your email" page read as an error | `needs_code` | fixture | — |
| FX-30 | SmartRecruiters (any DataDome site) | DataDome's page when its challenge doesn't draw ("Please enable JS and disable any ad blocker") reported as "no application form found" (live, `oth-12`), so the student wasn't told the site refuses automated browsers | The phrase is a bot-check sign: the run stops as `bot_blocked` and hands over. Nothing bypassed | `bot-block-nojs.html` (the live page); without the rule both new checks fail with the live `no_form` | — (the fix only changes the message; the site still blocks) |
| FX-25 | Greenhouse (any form) | Yes/no questions mentioning "current employer" or "current location" filled with the company or the city (GitLab: "Are you subject to any employment agreements… with your current employer…?", "Will you… require sponsorship for a visa to remain in your current location?"). Counted as answered, so readiness didn't list them | A question that starts like a yes/no question takes only a yes/no key, in `fill.js` and in the label guard | `yes-no-questions.html` (GitLab's wording; 5 of 7 checks fail without the fix); unit asserts in `extension.rs` | `gla2-01/02`: both questions left for the student and listed as required (6 → 8 and 3 → 5) |

Earlier in this release (22 December, merged from `ats-compat`): Keka and Recruitee boards read, Greenhouse places, country-only locations, Workday employer names, site-name employers, region codes, false skills (employer name, "Recruitment", French "vue"), work mode, Lever long questions, Breezy Yes/No labels, "*Required" markers, "full name" questions. See the 22 December report, section D.

The brief's known issues: Jobvite consent (FX-08, fixed and live-verified), SmartRecruiters French Apply (FX-07, fixed and live-verified up to the bot check), Recruitee navigation timeout (FX-09 and FX-19), false-positive skills (fixed 22 December, D9), name and address mapping (22 December D13/D14 and FX-17 in the label guard), missing mandatory questions (questions are always asked, never invented; FX-21 makes the page reading name them by their question), closed-job classification (expired SmartRecruiters and closed Recruitee postings correctly "no form" this pass; a closed Jobvite posting redirecting to the careers list is still reported "unreachable" rather than "closed", P3).

## 4. Live probes in this pass

All read-only; network cut before any fill; **0 submitted**.

| Run | Posting | Result | Correct? |
|---|---|---|---|
| rel-01..03 | Jobvite egnyte, insurity-in, progress | Closed: redirect to careers list or support page → no form | Yes |
| rel-04..06 | SmartRecruiters Ubisoft ×3 | Expired ("Ce poste a expiré") → no form | Yes |
| rel-07, 08 | Recruitee curotec, constructivedialogue | Closed ("We couldn't find this job") → no form | Yes |
| rel-09 | Recruitee BasisPath software developer | 20 fields; name, email, resume filled; employer questions left: not ready | Yes (question names: FX-21) |
| rel-10 | Taleo engie | Host doesn't exist (NXDOMAIN) | Dead link; message fixed (FX-20) |
| rel-11, 12 | Taleo pmg, towson | Apply → Taleo login → login required, handed over | Yes |
| open-01..03 | Jobvite egnyte ×2, progress | Apply → "Data Consent" step → no form | **No** → FX-08 extended |
| jv2-01..03 | the same three | consent step, handed to the candidate | Yes |
| open-04..06 | SmartRecruiters Ubisoft (French) ×3 | "Postuler" clicked, application page opened, DataDome bot check, not bypassed | Yes (FX-07 verified) |
| open-07 | Recruitee curotec | Apply clicked, form didn't open | **No** → FX-19 |
| rc2-01, 02 | the same posting, twice | 5 fields, ready, resume in the file box, Submit ("Send") found | Yes |
| open-08 | Recruitee BasisPath Linux admin | 17 fields; employer questions left: not ready | Yes (question names: FX-21) |
| fx21-01, 02 | Recruitee BasisPath ×2, after FX-21 | Same forms; required questions now read by name ("Are you a US citizen?", the clearance question, "What is your preferred work location?") instead of "Yes", "None" and a city | Yes |
| gla-01..03 (23 Dec) | Greenhouse: GitLab ×2, Figma | 23–26 fields; contact details and resume given; employer questions left: not ready 3/3 | **No** on GitLab ×2: two yes/no questions filled with the company and the city → FX-25 |
| gla-04..06 (23 Dec) | Lever: Allata ×3 | 28–33 fields; 5–7 employer questions left: not ready 3/3. A checkbox list "Have you worked with Frontend technologies (Angular/React/Typescript)?" got only the profile's own skill (React), which is right | Yes |
| gla-07..09 (23 Dec) | Ashby: Sophos ×3 | 12–16 fields; ready 3/3; resume in the file box 3/3; Submit found | Yes |
| gla2-01..09 (23 Dec) | the same nine, after FX-25 | The same, except GitLab's yes/no questions are now left for the student and listed as required | Yes |
| oth-01, 02 (23 Dec) | Workable ×2 | 24–33 fields; 6 filled each; employer questions and consent left: not ready | Yes |
| oth-03, 04 (23 Dec) | Keka ×2 | The job page drew without its styles and scripts; Apply opened nothing: "no form" | **No** (Keka was 4/4 on 22 Dec). Not diagnosed |
| oth-05, 06 (23 Dec) | Teamtailor ×2 | hiire: the page didn't load within 30 s. Hollis: 24 fields, employer questions and consent left | Yes for Hollis; hiire unknown |
| oth-07, 08 (23 Dec) | Breezy HR ×2 | Lava: 13 fields, 5 questions left. Tristero: 10 fields, **ready** | Yes |
| oth-09, 10 (23 Dec) | JazzHR ×2 | 8 fields each, reCAPTCHA on both (the student's); one ready except the robot check, one with 2 questions left | Yes |
| oth-11 (23 Dec) | Recruitee BasisPath | 20 fields; resume in the file box; 4 employer questions left | Yes |
| oth-12 (23 Dec) | SmartRecruiters Ubisoft | DataDome's "enable JS" page, reported as "no form" | **No** → FX-30 |
| oth-13 (23 Dec) | Jobvite Egnyte | Country and data-consent step, handed to the candidate | Yes |


## 5. Supervised real-application plan (20–30 applications)

**Status: pending your approval.** Nothing below has been done. No application will be submitted without the student's explicit approval in MATRIX for that job, and only for a job the student genuinely wants.

### Who and what

- 5–10 invited students, each with their own real profile and resume (no invented candidate data).
- 20–30 applications over 2–3 weeks, spread so each partially supported ATS gets at least 2: Greenhouse 4, Lever 4, Ashby 3, Workable 3, Keka 3, Recruitee 2, Teamtailor 2, Breezy 2, JazzHR 2, and 3–5 email applications (kept separate in every metric).
- Candidate-assisted platforms (Workday, iCIMS, Taleo, Jobvite, SmartRecruiters) only through the extension, recorded separately.

### Each application, in order

1. Public job extraction: the job's title, company, location, salary, skills as MATRIX read them, against the page. Record mismatches.
2. Application page discovery: did Apply lead to the form?
3. Form detection: fields found vs. fields on the page (count both).
4. Field mapping: for every field MATRIX filled, right / wrong / left empty.
5. Form filling: the student checks the screenshots before approving.
6. Resume upload: did the form show the file as accepted?
7. Multi-step: steps reached / total.
8. Candidate approval: the student approves in MATRIX (recorded in the audit log).
9. Submission: MATRIX presses Submit once, or the student does (extension).
10. Employer confirmation: the page's message and the confirmation email (the student forwards or screenshots it; no inbox access).

### Record (one row per application, `docs/release/evidence/real-applications.csv`)

`date, student (initials), ats, job url, channel (browser/extension/email), extraction ok, fields found/on page, mapped right/wrong/empty, resume accepted, steps, approved at, submitted by (MATRIX/student), outcome (confirmed/unconfirmed/unknown/failed), confirmation (page/email/none), duplicate?, problems, feedback id`

### Measures and stop rules

Extraction accuracy, field detection and mapping accuracy, completion rate, upload success, hand-off rate, submissions, employer confirmations, duplicates (must be 0), unknown outcomes. **Stop and fix before continuing** on: any wrong value submitted, any duplicate, any submission without approval, any unknown outcome not settled with the student within a day.

A platform moves to "production-supported" only with: passing regression tests, at least 5 distinct live forms, at least one employer-confirmed real submission, no open critical issue, and documented unsupported cases.

## 6. Remaining

- No real submission on any platform (the plan above).
- Bot checks (DataDome, Cloudflare) stop the cloud browser on SmartRecruiters, Workday and SuccessFactors pages; MATRIX will not bypass them.
- The form behind Jobvite's consent step and behind Taleo's sign-in has never been seen.
- BambooHR untested; iCIMS unreachable from the test network.
- A closed Jobvite posting that redirects to the careers list is reported "unreachable", not "closed" (P3).
- No scheduled live probe: markup changes are found only when a student hits them (the nightly readiness check covers production companies' forms only).
