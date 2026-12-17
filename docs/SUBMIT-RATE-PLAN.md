# Raising the share of jobs MATRIX can submit

How many live listings the agent can take from "Auto apply" to a submitted
application, measured on the real apply pages, and the plan to raise it.
Every phase is built, tested, pushed, then tested again on the live forms.

## How it is measured

`worker/probe.mjs` opens one live apply page per site and runs the filler
**dry** with a complete made-up profile. It clicks Apply if it needs to and
works out what it would fill. It types, ticks, attaches and submits nothing.
Each site is weighted by its number of open jobs.

"Clear" means the form was found and no required field is left that MATRIX
can't answer. A clear form still needs the candidate's approval, and
sometimes a robot check they complete themselves. Clear is the ceiling for a
listing, not a guarantee.

*This is how the figures up to Phase 6 were measured. They counted a form as
clear when its fields matched, which turned out to be too generous. Phase 7
measures again, with the form really filled and its Submit button checked.*

## Baseline (2026-12-10, 199 live jobs, 33 sites)

| Outcome | Share of jobs |
|---|---|
| Form found, clear | **18%** |
| Form found, required questions left | 40% |
| No form, the page shows an email address | 30% |
| No form, links to a job board (Google Forms) | 1% |
| No form found, or page error | 12% |

Separately, 41 jobs (21%) belong to 12 companies with a published hiring
address. Those already go by email, but the candidate sends each email
themselves. So MATRIX submits 0% of them.

What blocks them, from the probe:

| Blocker | Jobs | Fix |
|---|---|---|
| Keka: required `gender` (every Keka form) | 50 | Optional answer the candidate gives once |
| Keka: image captcha (every Keka form) | 50 | The candidate types it in the live view at submit |
| Keka: "Native place" | 28 | Optional answer the candidate gives once |
| Keka: "Available to join (in days)" | 6 | From the notice period (30 days → 30) |
| Keka/others: "Skills", "Key skills", "Technology" | 20 | From the profile's skills |
| AIS Technolabs: their ATS needs an account | 38 | None. MATRIX never signs in. |
| Workable: no Apply button (an "Application" tab) | 12 | Open the form's own address (`…/apply/`) |
| Svaapta: the button says "Apply to Job" | 8 | Wider Apply wording |
| Monthly/annual salary questions | 11 | Converted from the candidate's CTC |
| "Why do you want to join…?", "Reason for change", "Write your message" | 13 | AI draft, shown for approval (with consent) |
| Address, PIN code, best time to call | 8 | Ask once, saved for every form |
| Position applied for, "+91", lone "First"/"Last" labels, "term conditions" | 6 | Filler rules |
| Email-only companies (the candidate sends the email) | 41 | MATRIX sends the approved email |

## Safety rules (apply to every phase)

1. **No invented facts.** Every value comes from one of three places:
   - the candidate (profile, answers, a question they answer once);
   - an exact conversion of their answer: LPA to monthly or annual, notice
     period to days, a Gujarat city to "Gujarat";
   - an AI draft of an open-ended answer, which they read before anything is
     sent.
2. **Personal questions are the candidate's only.** AI and defaults never
   answer these: gender, date of birth, caste, religion, disability,
   nationality, salary, references, IDs. Gender and native place are filled
   only from the candidate's own optional answers. "Prefer not to say" is
   used when that is what they chose.
3. **The approval gate stays.** Nothing is submitted until the candidate
   approves the filled form. AI-written text is listed separately in the
   approval message.
4. **Robot checks are solved by the candidate.** Image captchas are typed by
   the candidate in the live view. MATRIX never reads or guesses them.
5. **No accounts, no logins.** Sites that need an account (AIS Technolabs,
   Workday) stay with the candidate.
6. **Email only to the company's published hiring address, after approval.**
   The email:
   - is sent from MATRIX, with Reply-To and Cc set to the candidate;
   - attaches the resume;
   - stays within the existing per-company and daily limits;
   - is recorded in the audit log;
   - is off unless SMTP is configured.
7. **Nothing leaves the page when measuring.** Probes and the nightly audit
   fill the form only after the browser's network is cut, with a made-up
   profile, and never press Submit.

## Phases

### Phase 1: Keka and the filler's coverage (target +25 points)
- Image captcha: detect it and don't count it as "required and unknown".
  At submit, show it in the live view; the candidate types the characters,
  and the worker enters them and presses Submit.
- New optional standard answers: gender (options include "Prefer not to
  say"), native place, full address, PIN code. They appear in Settings →
  Application answers automatically.
- Profile skills reach forms ("Skills", "Key skills", "Skill set",
  "Technology").
- "Available to join (in days)" from the notice period.
- Salary questions: monthly or annual, in LPA or rupees, from the CTC.
- Position applied for: from the job's title.
- Phone country code "+91"; "First"/"Last" labels; state from a Gujarat
  city; "term(s) and conditions" consent.
- Workable, Lever and Ashby: open the application form's own address.
  Apply wording widened ("Apply to job", "Apply online", "Apply here").
- Tests: new fixtures modelled on the probed Keka, Svaapta and salary forms;
  unit tests for conversions; e2e.

### Phase 2: answers written once reach every form (target +5 points)
- The candidate's own saved questions (custom answers) are sent to the
  filler. Today they never reach a form.
- When a run stops on required questions, the candidate answers them on the
  agent screen. They are saved to their answers and the fill is retried. The
  same question on any later form is filled.

### Phase 3: AI drafts for open-ended questions (target +5 points)
- Only for required text questions that ask for motivation or a free answer
  ("Why do you want to join…?", "Reason for change", "Tell us about
  yourself", "Message"), and only with the candidate's AI consent.
- Grounded in the profile, resume skills and the job, and checked before
  use:
  - no numbers, dates or links that aren't in the profile;
  - no placeholders;
  - a length limit;
  - honours a stated minimum length.
- Kept on the run, so the submit task types exactly what was approved.
- Listed in the approval message as "Written by AI, check before you
  approve".

### Phase 4: MATRIX sends approved email applications (target +15–20 points)
- With `SMTP_URL` set, approving an email application sends it:
  - from `SMTP_FROM`, with the candidate's name;
  - Reply-To and Cc the candidate;
  - resume attached.
- Without SMTP, today's flow stays: the candidate sends it from Gmail.
- Tests: a local SMTP sink in the e2e.

### Phase 5: measure again
- Probe again; compare with the baseline; update this file and README.

## Expected result

| | Baseline | After all phases (projected) |
|---|---|---|
| Clear page forms | 18% | ~45–50% |
| Email applications MATRIX can send | 0% | ~20% |
| **Jobs MATRIX can submit after approval** | **~18%** | **~60–70%** (ceiling 81%: AIS Technolabs' 19% needs an account) |

Real-world results will be lower than the projection. Candidates won't
always fill in the optional answers, pages change, and robot checks time
out. The nightly check and `browser.outcomesByAts` in the admin metrics show
the real rate.

## Progress

| Phase | Commit | What it changed | Measured after it |
|---|---|---|---|
| 1. Keka and filler coverage | `5812c13` | picture codes typed by the candidate in the live view; gender, address, PIN, state, skills, salary units, table layouts | form ready: 18% → 33% of jobs |
| 2. Answer once, fill again | `a0b949d` | a hand-off lists the form's questions; answers are saved and the form is filled again; Apply clicked when a page shows only a newsletter box | Workable (12 jobs) now reaches its form |
| 3. AI drafts | `368ffaa` | "why us / reason for change / your message" drafted from the profile and job, with consent, checked, shown for approval | no extra jobs on its own: every such question in the sample sits on an email-channel company or next to a factual question |
| 4. MATRIX sends approved email | `542740f` | Send it for me over SMTP, to the published address only, once, Cc the candidate | 41 email-channel jobs (21%) no longer need the candidate's mail app |
| 5. Measure again | `a8e93dd` | hidden file inputs in closed modals, slow Keka pages | see below |

### Result (2026-12-10, same 199 jobs, 33 sites, dry run)

| How the job is sent | Gender answered | Gender "prefer not to say" |
|---|---|---|
| Email, sent by MATRIX after approval | 21% | 21% |
| Form filled and submitted by the browser after approval | 44% | 28% |
| **Sent with nothing but approval** | **65%** | **49%** |
| Form, after the candidate answers its questions once | 11% | 28% |
| **Sent, counting one-time answers** | **76%** | **77%** |
| No form found (Workday, Zignuts' contact page) | 6% | 5% |
| Needs an account (AIS Technolabs) | 19% | 19% |

Notes:
- Keka has no "prefer not to say" option, so Keka jobs (Matrix Comsec 24, Prakash 9) need the candidate's gender, asked once.
- Most Keka forms show a picture code: the candidate types it in the live view, so those submits take one more tap.
- "Email, sent by MATRIX" needs `SMTP_URL` and `SMTP_FROM` in production; without them the candidate sends the approved email from Gmail in one tap.
- Sites move between categories by about 5 points from run to run (slow pages, dropped TLS sessions on the test machine).
- The ceiling without signing in to AIS Technolabs' ATS is 81%.

### Phase 6: account sites, assisted (`013584c`)

Workday, iCIMS and AIS Careers need the candidate's own account, so MATRIX's browser never applies there and MATRIX never signs in or handles passwords. Instead the candidate signs in, and the extension fills each page ("Fill page 2, 3…"); the candidate presses Next and Submit. AIS Careers applies with the candidate's AIS profile: set up once (the extension fills the profile page), then each AIS job is one "Sign in & Apply".

The filler also got wider: dropdowns whose options load late (Workday), work-experience entries, Lever's radio and checkbox questions (skill boxes ticked only for the candidate's exact skills), education levels, experience in years and months, nationality, headline.

| How the job is sent (gender answered, 2026-12-10) | Share |
|---|---|
| Email, sent by MATRIX after approval | 21% |
| Form filled and submitted by the browser after approval | 47% |
| **Sent with nothing but approval** | **68%** |
| Form, after the candidate answers its questions once | 8% |
| Account site, the candidate signs in and the extension fills each page | 20% |
| **Covered (sent, or assisted page by page)** | **95%** |
| No form found (Zignuts' contact page) | 5% |

Eight sites timed out on the test machine's network during this run; their result is taken from the run before. The account-site forms sit behind a login, so they are covered by fixtures (`workday-style.html`) and the extension e2e, not by the live probe.

### Phase 7: proof instead of field counts (2026-12-16)

Forms were counted as clear although they could not be sent: the consent box was left unticked, the resume box was hidden, Submit was disabled, or the "form" was a sign-in page. The worker now fills each form, then checks that it can be sent (`worker/readiness.mjs`). A submission counts only when the page confirms it. See [REFERENCE.md](REFERENCE.md).

Measured on 192 open jobs at 32 companies. 56 live pages were filled with the network cut, and each stands for its company's other jobs. Each job is counted once. The profile was complete and had allowed required consents. Nothing was submitted.

| What an application needs | Jobs | Share |
|---|---|---|
| Form: approval, and the candidate does the robot check | 66 | 34.4% |
| Email to the company's published address: approval | 41 | 21.4% |
| Form behind a sign-in (Zignuts) or Apply opens an email (Sufalam): email to the official address, approval | 18 | 9.4% |
| **Approval, and at most a robot check** | **125** | **65.1%** |
| Form, after the candidate answers its own questions | 27 | 14.1% |
| **With those answers** | **152** | **79.2%** |
| The candidate's own account (AIS Technolabs 37, Openxcell 1) | 38 | 19.8% |
| No form found (Mastercard) | 2 | 1.0% |

Measured the same way, the code before this phase reached 29%.

- The 59 email jobs (30.7%) need working SMTP. Without it MATRIX can send 34.4%, or 48.4% with answers, and the candidate sends the emails.
- These are forms that can be sent, not applications that were. Real results are in `submissions` and `browser.outcomesByAts`.
- Going past 79% needs the candidate's own sign-in, where the extension fills the pages.
