# ATS compatibility report

Job-by-job and vendor-by-vendor detail: [ATS-VENDOR-MATRIX.csv](ATS-VENDOR-MATRIX.csv). Field detail: [FORM-FIELD-ACCURACY.csv](FORM-FIELD-ACCURACY.csv).

**No employer received an application during this audit.** Live forms were filled with the network cut, so nothing could be sent. No vendor is rated "fully supported", because no confirmed submission to a real employer was found.

## Live inventory

MATRIX's own crawler, 16 December 2026, second crawl (38 of 38 sources read):

- **190 open jobs at 33 companies.** 105 companies are listed; 38 have an automated source.
- The earlier figure of 192 jobs and 56 pages could not be reproduced exactly, because its raw data was not found.

| Class | Meaning | Companies | Jobs | Share of jobs |
|---|---|---|---|---|
| A | Fully supported and tested | 0 | 0 | 0% |
| B | Partly supported: form filled on the live page | 16 | 93 | 48.9% |
| C | Detected, not working or not tested | 1 | 2 | 1.1% |
| D | Unsupported | 0 | 0 | 0% |
| E | Needs the candidate to sign in | 2 | 37 | 19.5% |
| F | Applied for by email | 14 | 58 | 30.5% |
| G | Unknown | 0 | 0 | 0% |

## How many jobs can MATRIX get ready to send?

53 live pages at 19 companies were filled, standing for 132 form-based jobs. Each result was extended to the company's other openings.

| Situation | Numerator / denominator | Share |
|---|---|---|
| Complete profile, no extra answers | (68 form + 58 email) / 190 | **66.3%** |
| Complete profile, and the candidate answers the company's own questions | 150 / 190 | **78.9%** |
| Default profile (gender "prefer not to say"), no extra answers | 76 / 190 | **40.0%** |
| Default profile, with answers | 137 / 190 | **72.1%** |

The earlier 65.1% and 79.2% hold up, but **only for a candidate who has filled in every optional answer**.

"Ready to send" means the form is filled and the candidate can approve it. It is not a submission rate. 62 of the jobs also sit behind a robot check that only the candidate can complete.

Limits:
- One to four pages were opened per company.
- Results moved between runs. Aubergine, Prakash and OpenXcell showed no form in one run and a form or sign-in page in the next.

## Vendors

| Vendor | Class | What exists |
|---|---|---|
| Keka | B | Crawler, filler and fixtures; 17 live pages at 5 tenants filled. Image captcha on forms |
| Workable | B | Crawler, fixture, 4 live pages filled (one company). Every page has company questions |
| Lever | B | Crawler, fixture, 1 live page. 11 of 43 fields filled, the rest are the candidate's |
| Custom sites | B | 26 live pages at 9 companies; fixtures for 7 |
| Workday | E | Crawler and extension guide. Both live pages failed before a form. The two jobs count as C above |
| iCIMS | E | Detection and extension guide only |
| AIS Careers, Google Forms | E | Sign-in page on all 3 live pages |
| Greenhouse, SmartRecruiters, Ashby | C | Recognised by address. No form has been tested |
| Taleo, Jobvite, BambooHR, Darwinbox, Zoho Recruit, Freshteam, Recruitee, Breezy, JazzHR, SuccessFactors, Oracle, Pinpoint | D | No code |

## Field accuracy

One 46-field control form, rendered five ways: plain HTML, React 19, Vue 3, inside an iframe, and loaded late. 30 fields have a known answer. 16 must stay blank or be asked.

| Measure | Result | Share |
|---|---|---|
| All decisions right, across five variants | 210 / 230 | 91.3% |
| Fields with a known answer filled correctly | 135 / 150 | 90.0% |
| Fields correctly left blank | 75 / 80 | 93.8% |
| Shadow DOM variant: fields filled | 0 / 30 | 0% |
| Resume attached, readable variants | 5 / 5 | 100% |
| Resume attached, shadow DOM | 0 / 1 | 0% |

All five variants gave the same result, so this is really one 46-field sample.

- **Wrong value:** "Emergency Contact Number" gets the candidate's own number, every time.
- **Left blank though known:** Country, Preferred Location, the yes/no work-authorisation choice.
- **Multi-step form:** only step 1 was filled, and nothing was submitted.
- **Page reload:** the form is empty afterwards and must be filled again.
- **Angular:** not tested with a real Angular app.

Fixtures passed: 113 of 113 checks in `ats-regression.mjs`, and no failure in `fill-fixtures.mjs`. They cover forms the filler was tuned on, so they show no regression rather than accuracy on new sites.

## Resume upload on live pages

| Outcome | Pages (of 53) |
|---|---|
| File seen in the form's file box | 23 |
| Page shows the file name | 2 |
| Given to the page, not confirmed | 22 |
| Not asked for | 1 |
| No form reached | 5 |

Confirmed on 25 of 47 pages that took a file (53.2%). Vendor sites upload the file to their server at once, and that was impossible with the network cut. So 53.2% is a floor, not a failure rate.

## Candidate answers

- Saved answers: values typed on the control form matched the profile except for the one emergency-contact error.
- Required questions without a saved answer stayed blank and were asked.
- AI-drafted answers are weaker. See [AI-FEATURE-QUALITY.md](AI-FEATURE-QUALITY.md).
