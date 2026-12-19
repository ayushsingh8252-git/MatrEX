# ATS compatibility matrix

Two different things are shown here, and they are kept apart:

- **Live level** (0–7): what real employer forms have shown. Only live
  evidence counts: real runs and the nightly read-only checks, as computed by
  `GET /api/admin/ats-analytics` → `qualification`.
- **Mock coverage**: what the regression suite proves against mock forms
  shaped like each vendor's. It shows the code works; it says nothing about
  how often real forms of that vendor will work.

Levels: 1 detected · 2 form reached · 3 form understood · 4 filled and
validated · 5 upload verified · 6 multi-step done · 7 real submission
confirmed by the employer's page.

## Levels

| ATS | Priority | Mode | Live level before | Live level after | Production-supported | Why not higher |
|---|---|---|---:|---:|---|---|
| Keka | 1 | automated | 4 | 4 | No | No independently confirmed real submission; text CAPTCHA needs the candidate |
| Company site (custom forms) | 1 | automated | 4 | 4 | No | Every form differs; no confirmed real submission |
| Workable | 1 | automated | 3 | 3 | No | No live Workable form re-tested in this phase; upload not verified live |
| Lever | 1 | automated | 3 | 3 | No | No live Lever form opened in this phase; hCaptcha |
| Greenhouse | 2 | safe fill | 1 | 1 | No | Mock only; no live form opened |
| Ashby | 2 | safe fill | 1 | 1 | No | Mock only |
| SmartRecruiters | 2 | safe fill | 1 | 1 | No | Mock only; closed shadow roots unsupported |
| Workday | 3 | candidate-assisted | 1 | 1 | No (by design) | Account creation per employer; steps save to Workday |
| iCIMS | 3 | candidate-assisted | 1 | 1 | No (by design) | Sign-in before the form |

**No live level changed in this phase.** Opening real employer forms or
submitting real applications needs the candidate's explicit, supervised
approval, and none was given for this phase. The qualification code now
computes these levels from production data, so they will move only when real
evidence arrives. **No ATS is production-supported. Nothing is at level 7.**

## Mock coverage (regression suite)

| ATS | Mock(s) | Detected | Form reached | Filled + validated | Upload verified | Multi-step | Mock submit confirmed | Field accuracy on mock |
|---|---|---|---|---|---|---|---|---|
| Keka | 4 tenant variants (from live pages) | by host | yes | yes | yes, and a refused upload is caught | n/a | yes (success page) | see ATS-TEST-RESULTS.md |
| Company site | WPForms, CF7, Codezeros, Rlogical, Seaflux, Albiorix, … (from live pages) | default | yes | yes | yes | client-side steps allowed | yes | see ATS-TEST-RESULTS.md |
| Workable | Civica (from a live page) | by `data-ui` markup | yes | yes (needs answers, by design) | yes | n/a | not tested | see ATS-TEST-RESULTS.md |
| Lever | shaped mock | by `cards[…]` markup | yes | yes | yes | n/a | yes (/thanks) | 7/7 |
| Greenhouse | shaped mock | by `job_application[…]` markup | yes | yes | yes | n/a | yes (/confirmation) | 7/7 |
| Ashby | shaped mock | by `_systemfield_` ids | yes | yes | yes | n/a | yes (thank-you in place) | 5/5 |
| SmartRecruiters | shaped mock, web components | by `spl-*` tags | yes (shadow DOM) | yes | yes | 1/1 client-side flow done; a saving flow stopped | yes | 7/7 |
| Workday | shaped mock | by `data-automation-id` | — | not attempted (assisted) | — | — | — | nothing typed |
| iCIMS | shaped mock in an iframe | by `icims_content_iframe` | sign-in detected | not attempted | — | — | — | — |

"From live pages" fixtures were trimmed from real employer forms in earlier
work. "Shaped mock" fixtures were written from each vendor's public form
structure. They are not copies of a live page, and they may miss real
variations.

## Capabilities per adapter

`yes` = covered by a mock test · `partial` = common case, known limit ·
`candidate` = the candidate does it · `no` = not supported.

| Capability | Keka | Custom | Workable | Lever | Greenhouse | Ashby | SmartRecruiters | Workday | iCIMS |
|---|---|---|---|---|---|---|---|---|---|
| Detection | yes | partial | yes | yes | yes | yes | yes | yes | yes |
| Navigation to the form | yes | yes | yes | yes | yes | yes | yes | partial | partial |
| Login detection | yes | yes | yes | yes | yes | yes | yes | candidate | candidate |
| Form extraction | yes | yes | yes | yes | yes | yes | partial | partial | partial |
| Field classification | yes | yes | yes | yes | yes | yes | partial | no | no |
| Candidate-data mapping | yes | yes | yes | yes | yes | yes | yes | no | no |
| Required fields | yes | yes | yes | yes | yes | yes | yes | no | no |
| Dropdown / checkbox / radio | yes | yes | yes | yes | yes | yes | yes | no | no |
| Uploads | yes | yes | yes | yes | yes | yes | yes | no | no |
| Multi-step | no | partial | no | no | no | no | partial | no | no |
| Validation errors | yes | yes | yes | yes | yes | yes | yes | no | no |
| Submission preparation | yes | yes | yes | yes | yes | yes | yes | no | no |
| Result verification | yes | partial | partial | partial | partial | partial | partial | no | no |

The source of truth is `worker/adapters.mjs`. A test fails if an adapter
leaves a capability out.

## Known limitations (from the adapters)

- **Keka**: the picture code (text CAPTCHA) is typed by the candidate in the live view. Keka parses the resume into the form, and the approved answers are written after it.
- **Workable**: one page; Cloudflare Turnstile is done by the candidate; confirmation wording is matched generically.
- **Lever**: custom "cards" questions are answered only from saved answers. Location suggestions are not picked; the city is typed. hCaptcha is done by the candidate.
- **Greenhouse**: education and employment repeaters are not filled. Invisible reCAPTCHA may escalate to the candidate.
- **Ashby**: its "autofill from resume" is not used.
- **SmartRecruiters**: closed shadow roots can't be reached. Steps that save to the site stop the run.
- **Workday / iCIMS**: MATRIX never creates accounts or signs in. The candidate applies, with the extension filling each step.
- **All**: no CAPTCHA is ever solved by MATRIX, and no access control is bypassed.
