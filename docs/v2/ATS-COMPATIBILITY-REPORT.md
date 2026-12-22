# ATS compatibility, agent execution and QA report

> Updated by `docs/release/FINAL-ATS-COMPATIBILITY.md` (23 December 2026): Jobvite's consent step, SmartRecruiters' French Apply and the Recruitee click were fixed and re-probed live; Taleo was probed. This report's method and per-vendor detail still apply.

Branch `ats-compat` (from `post-merge-audit`), 22 December 2026. It tests the merged implementation: Apply Anywhere's reader (`server/src/apply_anywhere.rs`, `server/src/crawler/sources.rs`), the shared form filler (`extension/fill.js`), and the cloud browser (`worker/forms.mjs`, `worker/readiness.mjs`, `worker/adapters.mjs`). No new engine was written. Nothing here was merged or deployed.

Earlier ATS documents still stand for what they measured: `docs/audit/2026-12-matrix-audit/ATS-COMPATIBILITY-REPORT.md` (16–17 December audit), `ATS_SUPPORT_MATRIX.md` and `ATS-COMPATIBILITY-MATRIX.md` (levels from real runs). This report adds the 22 December live checks and the fixes they led to.

**What the evidence can and cannot show.**
- Reading a job is not applying for it.
- Filling a form is not submitting it.
- **No application was sent to any real employer in this work, so no platform has a verified submission.**

Every live form check ran read-only. The browser opened the public apply page, then cut itself off from the network (`worker/forms.mjs`: every request aborted, then offline), and only then filled a made-up profile. Submit is never pressed. CAPTCHAs, Cloudflare, DataDome and sign-in pages were recorded and left alone.

## A. Executive summary

| | Count |
|---|---|
| Platforms examined | 16 ATS platforms (the brief's 15 plus Teamtailor) and employers' own forms. Live: 14 ATS plus SAP's own careers site for reading, 12 ATS plus SAP's site for forms. Taleo and BambooHR were not tested live (no public posting found in this session). |
| Live job pages read | 63 links; 52 read completely, 1 needs details, 6 closed and refused, 4 unreachable |
| Live application forms inspected (read-only, network cut) | 38 pages, each probed twice (before and after the fixes) |
| Fixture and regression checks run | Rust 207 · fill fixtures 99 · ATS regression 196 · browser e2e 90 · API smoke 101 · feature smoke 131 · reliability 72 · egress 114 · Apply Anywhere e2e 78 · extension 45 · LLM e2e 35 · limits 20. Final counts are in section E. |
| Defects fixed, each with a regression test | 17, plus 1 untested path now covered (section D) |
| Defects or limits left open | 15 (section F), none of them silent: each ends in a clear status for the candidate |
| Applications submitted to real employers | **0** (no approval was given for one) |
| Real-model AI runs | **0**. No AI keys exist on this machine; AI behaviour was tested on mocks and rules only. |

**Recommendation: Limited ATS support** (section G).

## B. Compatibility matrix

Labels:
- **VERIFIED**: worked on every live page tested that could work (open posting, page reachable).
- **PARTIALLY VERIFIED**: worked live but not completely, or only up to a step before the employer's response.
- **FIXTURE TESTED**: passes against saved or mock pages only.
- **NOT TESTED**: no evidence either way.
- **BLOCKED**: live testing was stopped by the site (anti-bot, sign-in, network); nothing was bypassed.
- **UNSUPPORTED**: MATRIX deliberately does not do it, and hands the step to the candidate.

The columns:
- **Form filling** means filled inside the live page with the network cut.
- **Resume upload** means the file was given to the page's file box. Whether the employer accepted it can't be known offline.
- **Submission verification** means MATRIX reading an employer's confirmation. That has only been tested on mock employers.

| ATS | Job extraction | Form detection | Form filling | Multi-step | Resume upload | Submission verification | Overall |
|---|---|---|---|---|---|---|---|
| Greenhouse | VERIFIED (6/6) | VERIFIED (4/4) | PARTIALLY VERIFIED | NOT TESTED (single page) | PARTIALLY VERIFIED | FIXTURE TESTED | PARTIALLY VERIFIED |
| Lever | VERIFIED (4/4) | VERIFIED (3/3) | PARTIALLY VERIFIED | NOT TESTED (single page) | PARTIALLY VERIFIED | FIXTURE TESTED | PARTIALLY VERIFIED |
| Ashby | VERIFIED (6/6) | VERIFIED (3/3) | PARTIALLY VERIFIED (2/3 complete) | NOT TESTED (single page) | PARTIALLY VERIFIED | FIXTURE TESTED | PARTIALLY VERIFIED |
| Workable | VERIFIED (5/5) | VERIFIED (3/3) | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED |
| Recruitee | VERIFIED (4/4) | PARTIALLY VERIFIED (2/3) | PARTIALLY VERIFIED | NOT TESTED | NOT TESTED (not asked on 2/2) | NOT TESTED | PARTIALLY VERIFIED |
| Keka | VERIFIED (4/4) | VERIFIED (4/4) | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED |
| Teamtailor | VERIFIED (4/4) | VERIFIED (3/3) | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED |
| Breezy HR | VERIFIED (2/2 open) | VERIFIED (2/2) | PARTIALLY VERIFIED (1/2 complete) | NOT TESTED | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED |
| JazzHR | PARTIALLY VERIFIED (2/3 open) | VERIFIED (3/3) | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED | NOT TESTED | PARTIALLY VERIFIED (reCAPTCHA on 3/3: the candidate must solve it) |
| SmartRecruiters | VERIFIED (4/4 + 3/3 on jobs.sap.com) | BLOCKED / defect (0/3: DataDome 1, Apply button not found on 2 French pages) | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | PARTIALLY VERIFIED (reading only) |
| Jobvite | PARTIALLY VERIFIED (2/2 open; a closed one misnamed) | UNSUPPORTED (0/2: a country/consent step comes before the form) | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | PARTIALLY VERIFIED (reading only) |
| Workday | VERIFIED (6/6) | BLOCKED (Cloudflare 2/3; 1/3 no form without an account) | UNSUPPORTED (handed to the candidate by design; FIXTURE TESTED) | UNSUPPORTED | UNSUPPORTED | UNSUPPORTED | PARTIALLY VERIFIED (reading only) |
| SAP SuccessFactors | PARTIALLY VERIFIED (2 closed links correctly refused; jobs.sap.com 3/3) | BLOCKED (Cloudflare 2/2) | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | PARTIALLY VERIFIED (reading only) |
| iCIMS | BLOCKED (4/4 hosts don't resolve from this network) | BLOCKED | UNSUPPORTED (handed to the candidate by design; FIXTURE TESTED) | UNSUPPORTED | UNSUPPORTED | UNSUPPORTED | BLOCKED |
| Taleo | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED |
| BambooHR | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED |
| Employer's own form (no ATS) | PARTIALLY VERIFIED (JSON-LD pages; others need details) | FIXTURE TESTED (12 saved live pages) | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED | FIXTURE TESTED |

Two notes on the matrix:
- No row reaches VERIFIED overall, because no submission was made.
- "PARTIALLY VERIFIED" form filling means MATRIX filled what the profile can answer, and every page still had employer-specific questions. MATRIX asked the candidate about those and invented nothing.

## C. Evidence by platform

All checks were on 22 December 2026, from a local MATRIX (Docker stack `mxaa-e2e`), against public postings. Reading went through the API (`POST /api/me/apply-anywhere`, synthetic accounts). Forms went through `worker/probe.mjs` (the nightly readiness check, `checkForm`).

How to read the bullets:
- "read" = the job was read completely (status ready).
- Fields are counted on the live page.
- "filled" = filled from the synthetic profile with the network cut.
- "left" = required questions MATRIX asked the candidate about.

Identifiers are employer board ids and job ids from public URLs. No candidate data was used.

**Greenhouse**
- Reading: gitlab ×2, cloudflare ×2, figma ×2. Read through the board API (high confidence), 6/6.
- Defect fixed: Cloudflare's location is only "Hybrid"/"On-site", so the office now gives the place (D3).
- Forms (4 pages, gitlab, cloudflare):
  - 83 fields, 31 filled; each page left 1–4 employer questions (fluency in Dutch, sponsorship, "how did you hear").
  - Resume given to the file box; acceptance not confirmed offline.
  - Submit found 4/4.
  - No CAPTCHA seen before Submit.
- Fixture: Greenhouse mock fill → check → submit → confirmation page (ats-regression).

**Lever**
- Reading: palantir ×2, zoox, one earlier-audit job. API, 4/4.
- Forms (palantir ×2, zoox): 149 fields.
  - Before the fixes, Palantir's 300-character AI-notetaker question was reported as `cards[73796cde…][field0]`. It is now asked by its text (D11).
  - That fix exposed D17: a candidate's general consent to their application would have ticked "Yes, I consent" to AI notetakers. Fixed; it is now asked.
  - Fixture: Lever mock (links, custom cards, /thanks), and "without an answer, nothing is invented".

**Ashby**
- Reading: sophos ×2, ramp ×2, notion ×2. API, 6/6.
- Forms (sophos ×2, ramp):
  - 2 of 3 complete (ready).
  - One asks "Legal Name" separately from the name. Left to the candidate on purpose: a legal name can differ.
  - Resume placed in the form's own file box (3/3).
- Fixture: Ashby mock (drawn list, thank-you in place).

**Workable**
- Reading: huggingface ×2, blueground, two earlier-audit jobs. API, 5/5.
- Forms (3): 73 fields, 23 filled. Left: Hugging Face's "write it yourself" questions, Blueground's driving licence and weekend shifts. MATRIX asks the candidate about all of these and never guesses.
- Fixtures: workable-style, Civica (Workable).

**Recruitee** (new in this work)
- Reading: bunq ×2 (careers.bunq.com, the employer's own domain, which loads Recruitee's API), channable ×2. Was not read before; now 4/4 (D2).
- Forms:
  - bunq ×2: "What is your full name?" and "*(required)" labels now handled (D13, D14). 5 filled each; bunq's own questions (worked at bunq before, visa) left to the candidate. No resume asked.
  - channable: Apply click timed out (F, P3).

**SmartRecruiters** (and jobs.sap.com, which now uses SmartRecruiters-style ids)
- Reading: Ubisoft2 ×2, two earlier-audit jobs (microdata), 4/4. SAP: 3/3 through JSON-LD, after D6/D7 ("SAP Careers" is SAP).
- Forms, 0/3:
  - two French Ubisoft internships: Apply button ("Postuler") not found (F);
  - one DataDome block (left alone).
- Fixture: SmartRecruiters-style web components and two steps.

**Keka** (Indian ATS)
- Reading: aubergine, ecosmob, matrixcomsec, atyantik. Was 0/4 (needs details); now 4/4 through the careers page's public job list (D1).
- Forms, 4/4:
  - 121 fields, 55 filled.
  - Gender is asked unless the candidate saved an answer.
  - One page asks date of birth, which is never guessed.
  - A text CAPTCHA on all four: the candidate solves it.
  - Fixtures: Keka, plus "the site refuses the resume upload".

**Teamtailor**
- Reading: hiire, empower, career, hollis (JSON-LD), 4/4.
- Forms (3):
  - Labels end in "*Required", so first name, last name and address were not filled before. They are now (D13).
  - Filled went from 12 to 20.
  - 2 pages stay blocked because the profile's phone has no country code and the page rejects it. The check catches that, and the candidate must give an international number.

**Breezy HR**
- Reading: lava, tristero read. every-org and urrly are closed (404) and refused as not found.
- Forms: tristero complete; lava's Yes/No was asked as "YesNo", now asked by its question (D12).
- Fixtures: Breezy, honeypot untouched.

**JazzHR**
- Reading: sitecare, nitkatechnologies read. ipinfo's page has only Organization JSON-LD, so it needs details (asked). helios is closed (410).
- Forms (3):
  - Submit is a link (`<a id="resumator-submit-resume">`). Before, it was reported "submit missing" (blocked); now found 3/3 (D15).
  - reCAPTCHA on all three: the candidate solves it (status `user_action`).

**Jobvite**
- Reading: enphase-energy and ovt read. A closed NinjaOne posting redirects to a support page and is reported "unreachable" rather than "not found" (F, P3).
- Forms, 0/2: a country/data-consent step comes before the form. That consent is the candidate's to give, so it is not answered automatically (F).

**Workday**
- Reading: nvidia ×3, mastercard ×2, one earlier-audit job. CXS API, 6/6.
- Defect fixed: NVIDIA's postings named legal entities ("2100 NVIDIA USA", "IL00 Mellanox Technologies, Ltd."). Now "Nvidia" (D5).
- Forms: Cloudflare challenge 2/3, and one page with no form without an account. Workday applications need a candidate account, so MATRIX hands them over by design (fixture "Workday and iCIMS: handed to the candidate, nothing typed").

**SAP SuccessFactors**: two career-site links had closed and redirect to the listing; they were refused as "not a job". Forms on jobs.sap.com: Cloudflare 2/2.

**iCIMS**: 4 job hosts (careers-compsych, careers-iridium, careers-granicus, everwatch) don't resolve from this network. Blocked, not a reader defect. Fixtures cover detection and hand-off.

**Taleo, BambooHR**: discovery in this session did not produce a usable public posting on taleo.net or bamboohr.com. Not tested.

**Duplicate detection**: the first link read on each platform was pasted again by the same account. It returned the same intake and the same job, 13/13.

## D. Defects found and fixed

Severity:
- **High**: a wrong answer could reach an employer, or a whole platform fails.
- **Medium**: wrong or missing job data, or a form step needlessly stopped.
- **Low**: a cosmetic label or value.

Every fix has a test that fails without it.

| # | Issue | Severity | Root cause | Files changed | Fix | Regression test | Result |
|---|---|---|---|---|---|---|---|
| D1 | Keka links not read (0/4, needs details) | Medium | Keka pages render jobs with JavaScript; no reader | `crawler/sources.rs`, `apply_anywhere.rs`, `routes/apply_anywhere.rs` | Read the job from the careers page's public job list | `keka_and_recruitee_links_are_boards`; live 4/4 | Fixed |
| D2 | Recruitee not recognised, on recruitee.com or an employer's domain | Medium | No board or page rule | `crawler/sources.rs`, `apply_anywhere.rs`, `ats.rs` | Recruitee offer API; employer pages that call it | `a_careers_site_on_recruitee_is_read_through_its_api`; live 4/4 | Fixed |
| D3 | Greenhouse place "Hybrid"/"On-site" | Medium | Location field holds only a work mode | `crawler/sources.rs`, `crawler/normalize.rs` | Offices are the places; the work mode is kept | `greenhouse_places_come_from_offices_when_the_location_is_a_work_mode` | Fixed |
| D4 | No location when a page gives only a country (Jobvite, JazzHR) | Medium | Country was ignored | `crawler/sources.rs`, `apply_anywhere.rs` | Country or applicant location kept aside, used when no town | `a_country_or_applicant_location_is_kept_aside` | Fixed |
| D5 | Workday employer shown as a legal-entity code | Medium | Workday's org field used as is | `crawler/sources.rs` | Code removed, the employer's word kept | `workday_names_the_employer_not_its_legal_entity_code`; live NVIDIA | Fixed |
| D6 | Employer "SAP Careers" from a page's site name | Low | `og:site_name` used as is | `apply_anywhere.rs` | Careers-site wording cut | `a_site_name_becomes_the_employer` | Fixed |
| D7 | The same in the page's own JSON-LD (found in the final rerun) | Low | `hiringOrganization` used as is | `apply_anywhere.rs` | Same cut through `page_employer` | `a_site_name_becomes_the_employer`; live SAP 3/3 | Fixed |
| D8 | Places "Us", "Nyc" | Low | Title-casing of region codes | `crawler/normalize.rs` | Known codes keep capitals | `region_codes_keep_their_capitals`; live | Fixed |
| D9 | False skills: the employer's name, "Recruitment" boilerplate, French "vue" as Vue.js | Medium | Extractor saw company text and French | `crawler/normalize.rs`, `crawler/mod.rs`, `routes/apply_anywhere.rs`, `skills.rs` | Employer removed; Recruitment only for recruiting roles; French context checked | `job_skills_leave_out_the_employer_and_boilerplate`, `french_vue_is_not_vue_js` | Fixed |
| D10 | A "Hybrid" place didn't set the work mode | Low | Only "remote" was looked for | `crawler/normalize.rs` | Hybrid recognised | `a_remote_place_is_remote_work` | Fixed |
| D11 | Lever questions over 160 characters asked as `cards[…][field0]` | Medium | Label lookup stopped at a length limit | `extension/fill.js` | Previous-sibling question text used | fill-fixtures lever-style; live Palantir | Fixed |
| D12 | Breezy Yes/No asked as "YesNo" | Medium | The option texts were taken as the label | `extension/fill.js` | Joined option texts rejected as a label | fill-fixtures question-wording; live lava | Fixed |
| D13 | "First name*Required" not filled (Teamtailor); labels shown with "*Required" | Medium | Marker not removed before matching | `extension/fill.js` | Marker stripped in matching and display | fill-fixtures question-wording; live 12 → 20 filled | Fixed |
| D14 | "What is your full name?" not filled (bunq) | Medium | Question wording not a name rule | `extension/fill.js` | Rule added | fill-fixtures question-wording; live bunq | Fixed |
| D15 | JazzHR Submit (a link) not found, so the form was blocked | High | Only buttons/inputs searched | `worker/readiness.mjs` | A link in the form whose text is exactly a submit word | ats-regression "JazzHR (live markup)"; live 3/3 | Fixed |
| D16 | AI draft refused for mentioning "Kestrel's" (the employer) | Medium | Possessive read as an unknown name | `server/src/factcheck.rs` | Possessive removed before lookup | `adversarial_drafts_are_refused` (control) | Fixed |
| D17 | A general application consent ticked "Yes, I consent" to AI notetakers in interviews (exposed by D11, live Palantir) | High | The question cites the privacy policy, so it looked like an application consent | `extension/fill.js` | Opt-ins to recording or transcription need the candidate's own answer | fill-fixtures lever-style with a standing consent (failed before the fix) | Fixed |
| D18 | Browser lost before Submit on every attempt: untested path | Medium (test gap) | No test | `scripts/reliability-e2e.mjs` | Test added; behaviour was already right (handed back, nothing sent) | reliability-e2e | Covered |

Fixtures added: `scripts/fixtures/ats/late-form.html` (form drawn after 1.5 s, a conditional required question, a multi-select), `scripts/fixtures/ats/jazzhr.html`, `scripts/fixtures/forms/question-wording.html`, and Palantir's consent card in `lever-style.html`. The behaviour the late-form fixture tests was already correct, and it now has a test.

## E. Reliability metrics

**Reading live jobs** (63 links; final build):

| Measure | Result | Denominator |
|---|---|---|
| Read completely | 52 | 53 open, reachable postings (98%); 63 links in all |
| Needs details (asked of the candidate) | 1 (JazzHR, IPinfo) | 53 |
| Closed postings refused | 6 of 6, but 1 named "unreachable" instead of "not found" | 6 closed |
| Unreachable (network) | 4 (iCIMS DNS) | 63 |
| Title, company, location, work mode present | 52 each | 52 read |
| Responsibilities found | 40 | 52 |
| At least one skill | 32 (the others are mostly sales, finance or design roles) | 52 |
| Experience range | 20 (only where the ad states one) | 52 |
| Same link pasted twice → same job | 13 | 13 |
| Time to read: median / max | 1 s / 5 s | 63 |
| Earlier, before the reader fixes | 39 read | 55 links |

**Live forms** (38 pages, read-only, network cut; before → after fixes):

| Measure | Before | After | Denominator |
|---|---|---|---|
| Form reached and read | 27 | 27 | 38 pages |
| Stopped by anti-bot page (Cloudflare 4, DataDome 1), left alone | 6 | 5 | 38 |
| No form found (Jobvite gate 2, French Apply 2, Workday account 1) | 4 | 5 | 38 |
| Page error (Recruitee click timeout) | 1 | 1 | 38 |
| Fields filled | 195 | 205 | 609 fields on 27 forms |
| Required questions left for the candidate | 114 | 105 | 27 forms |
| Submit found | 24 | 27 | 27 forms |
| Complete (ready to send after approval) | 3 | 3 | 27 forms |
| CAPTCHA present (text 4, reCAPTCHA 3), left for the candidate | 7 | 7 | 27 forms |
| Resume placed in the page's file box (acceptance unknown offline) | 25 | 25 | 25 forms asking for one |
| Submissions sent | 0 | 0 | — |

The "after" probe of all 38 pages ran before D17 was found, and it ticked Palantir's AI-notetaker consent on 2 pages. After the D17 fix, those 2 pages were probed again: the question is asked, not ticked, and 10 fields are filled on each. The "after" counts include that correction. Most of the gain comes from Teamtailor names and addresses (D13), bunq's full name (D14) and JazzHR's Submit (D15). Most of what remains is questions only the candidate can answer: work rights, languages, referral source, written answers.

**AI answers:**
- Brief's question list: only the motivation questions are draftable. Unit test `ats_audit_question_list`.
- Adversarial drafts: 7 of 7 false claims refused:
  - 10 years of Kubernetes;
  - an AWS certification;
  - a PhD;
  - 30 LPA;
  - worked at Google;
  - "senior engineer";
  - Google's culture.
- The honest control is accepted, with both apostrophe forms (`adversarial_drafts_are_refused`).
- Mock-provider e2e: llm-e2e 35/35. This shows the plumbing, not a real model's accuracy. Real-model runs: 0 (no keys).

**Agent state machine** (reliability-e2e, mock employer):
- Leases, retries and hand-off pass, including the new case: a browser lost before Submit on all 3 attempts is handed back with `browser_failed` and no submission record.
- A pre-existing status race (status written before steps) is documented in `PRODUCTION-READINESS-AUDIT.md`. It is not changed here.

**Test runs:**
- During this work, one feature-smoke run failed 8 checks. The run was started without the Groq mock that suite needs, which is a harness mistake, not a product failure. It passed 131/131 when run as designed, before and after the final changes.
- No other failing or flaky runs were seen.

**Final run** (22 December 2026, the code as committed, images rebuilt from it; each suite run once):

| Suite | Result |
|---|---|
| Rust unit tests (`cargo test`, Docker) | 207 passed, 0 failed (196 before this work) |
| `fill-fixtures.mjs` | 99 checks, 0 failed |
| `ats-regression.mjs` | 196 passed, 0 failed |
| `browser-e2e.mjs` | 90/90 |
| `api-smoke.mjs` | 101/101 |
| `feature-smoke.mjs` (Groq mock) | 131 passed, 0 failed |
| `reliability-e2e.mjs` | 72/72 |
| `egress-e2e.mjs` | 114 passed, 0 failed |
| `apply-anywhere-e2e.mjs` | 78 passed, 0 failed |
| `extension-e2e.mjs` | 45/45 |
| `llm-e2e.mjs` (mock AI) | 35/35 |
| `limits-e2e.mjs` | 20/20 |

## F. Remaining limitations

| Priority | Limitation |
|---|---|
| P0 | No application on any platform has been submitted to and confirmed by a real employer. Submission verification is tested only on mock employers. |
| P1 | Anti-bot pages (Cloudflare on Workday and jobs.sap.com, DataDome on one SmartRecruiters page) stop the cloud browser. MATRIX says so and hands over; it never bypasses them. |
| P1 | CAPTCHAs (Keka text, JazzHR reCAPTCHA) need the candidate. |
| P1 | Workday and iCIMS applications need a candidate account: handed over by design. |
| P1 | No real-model AI evaluation (no keys on this machine); answer quality with a real provider is unmeasured. |
| P1 | Live reading was checked by hand once; nothing re-checks board APIs or page markup on a schedule. |
| P2 | Jobvite: a country/data-consent step before the form; MATRIX doesn't pass it (0/2). |
| P2 | SmartRecruiters in French: the "Postuler" button isn't found (0/2, one employer). |
| P2 | Resume acceptance by the employer can't be seen in a read-only check (22 of 25 "given, not confirmed"). |
| P2 | Pages with only Organization data (JazzHR IPinfo) need details from the candidate. |
| P2 | Taleo and BambooHR untested; iCIMS unreachable from this network. |
| P3 | A closed Jobvite posting redirecting elsewhere is reported "unreachable", not "not found". |
| P3 | Recruitee (Channable): the Apply click timed out once. |
| P3 | Salaries are understood in LPA only. |
| P3 | Ashby's "Legal Name" is asked even when the name is known (kept on purpose). |

## G. Recommendation

**Limited ATS support.**

Reading jobs is broad and checked live:
- 13 platforms read on real postings (12 ATS and SAP's own site);
- 52 of 53 open, reachable postings read;
- closed postings refused.

Applying is narrower:
- On Greenhouse, Lever, Ashby, Workable, Keka, Teamtailor, Breezy, JazzHR and Recruitee, MATRIX reaches and fills live forms. It finds Submit, and it stops at every employer-specific question, CAPTCHA and consent instead of guessing.
- Workday, iCIMS and SuccessFactors hand off. Jobvite's gate stops it, and so does one French SmartRecruiters page.
- No submission has reached a real employer.

That is not yet "controlled beta ready" for ATS applications. The first supervised submissions (section H) are the missing evidence.

## H. Next steps

| Severity | Step |
|---|---|
| P0 | With explicit approval, make one supervised real application each on Greenhouse, Lever and Ashby, with a real candidate who wants the job. Record the employer's confirmation email and how MATRIX read it. Until then submission stays FIXTURE TESTED. |
| P1 | Run the read-only probe (`worker/probe.mjs`) on a schedule against a small set of live postings per platform, and alert on change. |
| P1 | Evaluate AI drafts against a real model with keys in a test environment, using the brief's question list and the adversarial cases in `answer_drafts.rs`. |
| P2 | Jobvite's pre-form step: show it to the candidate as their own choice, never answered for them. |
| P2 | Localised Apply buttons (French first, from the SmartRecruiters pages). |
| P2 | Find public Taleo and BambooHR postings and run the same reading and probe checks; retest iCIMS from a network that resolves its hosts. |
| P3 | Name a redirect away from a closed posting "not found"; retry slow Apply clicks once. |
