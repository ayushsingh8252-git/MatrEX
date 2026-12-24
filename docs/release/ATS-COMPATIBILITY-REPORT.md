# ATS compatibility: MATRIX `final-release`, 24 December 2026

**No platform is Verified.** MATRIX has never submitted an application to a real employer: that needs your authorization and a consenting student (§4).

- **Partially supported, 9 platforms and employers' own forms:** MATRIX reaches the live form, fills what the student's profile answers, gives the resume and finds Submit. The student answers everything else and approves.
- **Browser-assisted, 5:** the student acts in their own browser.
- **Blocked, 2:** the site's bot checks stop automated browsers, and MATRIX doesn't bypass them.
- **Untested, 1.**

This report applies the brief's five classes to the evidence in `FINAL-ATS-COMPATIBILITY.md` (22 live postings on 11 platforms, 23 December, read-only, 0 submitted) and to this pass's Keka investigation (§3). Per-posting detail and the method are in that document. They are not repeated here.

## 1. Classes

| Class | Meaning here | Needs |
|---|---|---|
| **Verified** | Supported for real applications | Regression tests passing, ≥ 5 distinct live forms reached and filled, **≥ 1 employer-confirmed real submission**, no open critical defect |
| **Partially supported** | Works up to Submit on live forms; never submitted for real | Live forms reached and filled read-only; regression tests passing |
| **Browser-assisted** | MATRIX hands it to the student by design: their own account, sign-in or consent step. The extension fills in the student's own browser; the student presses Submit | Recognised live and handed over |
| **Blocked** | The site's bot check refuses automated browsers; nothing is bypassed | — |
| **Untested** | No live posting found | — |

## 2. Matrix

| Platform | Class | Live evidence (read-only) | What the student does | Open issue |
|---|---|---|---|---|
| Greenhouse | **Partially supported** | Form reached 4/4 (3/3 on 23 Dec); 23–26 fields; contact details and resume given | Employer questions: 0 of 3 forms were ready without them | FX-25 fixed (yes/no questions). Resume acceptance varies between runs |
| Lever | **Partially supported** | 3/3; 28–33 fields | 5–7 employer questions per form; 0 of 3 ready | The location autocomplete's answer is unproven offline |
| Ashby | **Partially supported** | 3/3; ready 3/3, twice; resume in the file box 3/3 | Approve | — |
| Workable | **Partially supported** | 2/2 on 23 Dec; 6 fields filled each | Employer questions and consent | — |
| Keka | **Partially supported** (re-checked; §3) | 22 Dec: 4/4. 23 Dec: 0/2 at 16:33, then 1 of 4 at 18:47–18:55 under load. **24 Dec, after FX-32: 4/4** (23–25 fields, 11–12 filled, resume given) | Consent, gender and other personal questions, and the picture code | Loads were intermittent from the test machine (§3). FX-32 reloads a page whose scripts were lost |
| Teamtailor | **Partially supported** | 1 of 2 on 23 Dec (the other didn't load within 30 s) | Employer questions and consent | — |
| Breezy HR | **Partially supported** | 2/2; 1 ready | Employer questions | — |
| JazzHR | **Partially supported** | 2/2; reCAPTCHA on both | The robot check; employer questions | — |
| Recruitee | **Partially supported** | 3/3 open postings after FX-19; resume in the file box 3/3 | Employer questions | — |
| Employer's own form | **Partially supported** (fixtures only) | 12 saved live pages as fixtures | Whatever the form asks beyond the profile | Each employer's form differs |
| Workday | **Browser-assisted** | Needs the candidate's account; Cloudflare on 2 of 3 | Signs in and applies with the extension | — |
| iCIMS | **Browser-assisted** | Hosts didn't resolve from the test network | The same | Never reached live |
| Taleo | **Browser-assisted** | Sign-in recognised 2/2 | The same | The form behind sign-in never seen |
| Jobvite | **Browser-assisted** | Data-consent step recognised 3/3 and handed over | Accepts the employer's terms if they agree, then the extension | The form behind consent never seen |
| Google Forms | **Browser-assisted** | Google sign-in recognised | Signs in | — |
| SmartRecruiters | **Blocked** | Apply reached 3/3 (French "Postuler" fixed, FX-07), then DataDome 3/3; DataDome's "enable JS" page reported as a bot check (FX-30) | Applies on the site or with the extension | — |
| SAP SuccessFactors | **Blocked** | Cloudflare 2/2 | The same | — |
| BambooHR | **Untested** | No public posting found | — | — |

**Deterministic coverage, all platforms above:** `scripts/ats-regression.mjs`, vendor-shaped fixtures in `scripts/fixtures/ats/`, many cut from live markup. It runs with no network in CI and in `scripts/test-all.sh`. Results: `PRODUCTION-DEPLOYMENT-REPORT.md` §2.

## 3. Keka: why 0/2 on 23 December

**What failed.**
- At 16:33 UTC both Keka postings came up as "no form".
- The screenshots (`oth-03`, `oth-04`) show the job page drawn **without any styles**, as plain HTML.
- Keka's page is built by scripts from `cdn.keka.com`. Without them, its "Apply for this job" button does nothing.
- On 22 December the same kind of pages worked 4/4.

**What I checked.** Everything below is read-only: pages opened, nothing typed into an employer's page, nothing submitted.

| Check | Result |
|---|---|
| The page's own asset hosts | `cdn.keka.com` (15 stylesheets and scripts; Azure Front Door), `fonts.googleapis.com`, `fonts.gstatic.com` |
| Does MATRIX's egress guard refuse any of them? | No. The worker's own vetter (`worker/egress.mjs`) allows all five hosts: every address is public |
| Load both pages in the worker image, three ways (MATRIX's guard and proxy, the proxy alone, no proxy), counting failed requests (`kekadiag`, 18:4x UTC) | All six loads drew the page whole: 8 stylesheets, jQuery, the Apply button. **One load lost its main document to `net::ERR_SSL_BAD_RECORD_MAC_ALERT`**, a TLS record damaged in transit, and the existing retry recovered it |
| The real probe, twice (`kk1`, `kk2`, 18:47–18:55 UTC, under heavy load from a parallel test run) | **prakashsoftware:** `kk1-01` reached the form (25 fields, 12 filled, resume given, consent and personal questions left, picture code present). `kk2-01`, minutes later, drew unstyled again: "no form". **ecosmob:** both timed out loading, while the same URL loaded in 0.96 s from the host |

**Conclusion.**
- **Not MATRIX's guard, and not Keka's markup.** The guard allows every host the page uses, and the form is still found and filled when the page loads whole.
- **The likely cause is this test machine's network.** The page's assets are lost in transit some of the time. The TLS record failure seen here is the same kind this machine shows elsewhere: Git's `SEC_E_MESSAGE_ALTERED` to github.com, cargo's "HTTP2 framing layer" errors. That is likely, not proven. Keka worked 4/4 on 22 December, including production's nightly check from AWS Sydney.

**What MATRIX did wrong.** It reported a half-loaded page as "no form".

**Fix, FX-32.** `worker/forms.mjs` `open()` counts the page's own scripts and stylesheets that fail on the way. If any did, it reloads the page once before reading it.
- What doesn't count: requests MATRIX's guard refused (`ERR_BLOCKED_BY_CLIENT`) and requests the page cancelled (`ERR_ABORTED`).
- Fixture `assets-lost.html`: a job page whose script, which wires Apply, is cut off on its first request. The check fails without the fix.
- The test also checks that a page that loaded whole isn't reloaded, and that a script that never arrives costs one reload only.

**Re-check after the fix:** §3.1.

### 3.1 Keka after FX-32

`kk3` and `kk4`, 24 December 06:11–06:12 UTC, on an idle machine, both postings twice:

| Run | Posting | Fields | Filled from the profile | Left for the student | Resume | Time |
|---|---|---|---|---|---|---|
| kk3-01, kk4-01 | prakashsoftware | 25 | 12 (name, phone, email, experience, salaries, notice, location, skills) | The data-processing consent, gender, and optional personal fields (date of birth, nationality); a picture code | given, not confirmed | 13–15 s |
| kk3-02, kk4-02 | ecosmob | 23 | 11 | The same | given, not confirmed | 14 s |

**4 of 4, 0 submitted.** The network was cut before every fill.

**What this doesn't separate.** Yesterday's failing probes took 53–120 s each, under the load of a parallel test run. These took 13–15 s. So these results don't show how much is the fix and how much is the quieter machine. The probe doesn't record whether a reload was needed. What is proven:
- a lost script no longer means "no form" (the fixture, which fails without the fix);
- Keka's live forms are reached and filled again.

Keka stays **Partially supported**, and is re-checked from production's own network once it is deployed.

## 4. Real submissions: status and plan

- **Status:** none submitted. That needs your authorization and each student's written consent (`STUDENT-BETA-OPERATIONS.md` §3).
- **Plan:** unchanged: `FINAL-ATS-COMPATIBILITY.md` §5.
  - 20–30 supervised applications by 5–10 consenting students, to jobs they genuinely want.
  - Start with Ashby, the only platform that reached "ready" on every live form, then Greenhouse and Lever.
  - Each row is recorded with the employer's confirmation.
  - Stop rules: any wrong value, duplicate or unapproved submission stops everything (`automation` stop, `STUDENT-BETA-OPERATIONS.md` §7).
- **Moving a platform to Verified:** a confirmed real submission on it, plus the evidence above.
