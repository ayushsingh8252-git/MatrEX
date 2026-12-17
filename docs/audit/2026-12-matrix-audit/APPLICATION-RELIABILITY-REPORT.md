# Application reliability report

Can MATRIX lose, repeat or misreport an application? Mock results and real results are kept apart below.

## Results

| Risk | What happened | Environment | Result |
|---|---|---|---|
| Sending without approval | Refused, 409 | Real SMTP, own mailbox | Pass |
| Three sends at the same moment | 200, 409, 409. One email | Real SMTP | Pass |
| Sending again later | 409 | Real SMTP | Pass |
| Resume changed after approval | 409, nothing sent | Real SMTP | Pass |
| Form submitted twice | Submitted exactly once | Mock site, real AI | Pass |
| Five applications created at once for one job | One row | Local stack | Pass |
| Five runs started at once | One run | Local stack | Pass |
| Worker lost while filling | Handed back, retried, up to 3 times | Mock site | Pass |
| Worker lost while submitting | Marked unverified, not resent | Mock site | Pass |
| API restarts while an email is going out | Marked unverified; candidate is asked | Mock SMTP | Pass |
| Employer page rejects the form | Not marked sent; page's error shown | Mock site, real AI | Pass |
| Database down | Error after 7.9 s; recovered 0.5 s after it returned | Local stack | Pass, slow |
| **API dies while preparing a run** | Still "Preparing" 4 minutes later. Starting again returns the stuck run; only Cancel frees it | Simulated | **Fail** |
| **Email bounces later** | Not noticed. The tracker says Submitted | Real SMTP | **Fail** |

`reliability-e2e.mjs` passed 61 of 61 on its third run. Run 1 stopped early on a race inside the test. Run 2 lost 2 checks when Chromium crashed for lack of memory.

## What "submitted" means

| State | Proof behind it |
|---|---|
| Approved | The candidate's stored approval |
| Submitted, unverified | Submit was pressed, or the mail server accepted the email |
| Submitted, confirmed | The page said so, or the candidate said so |

The application page explains this honestly. The tracker list does not: confirmed and unconfirmed both read "Submitted" (see [UI-UX-AUDIT.md](UI-UX-AUDIT.md)).

## Not proven

- **No confirmed submission to a real employer was found**, in the code, the docs or the local database. The real success rate is unknown.
- Captcha hand-over was tested on fixtures only.
- The crash during preparation was simulated by setting the database state and killing the API.

## Fix first

1. A sweeper for runs stuck in "Preparing" (MX-12).
2. "Sent, not confirmed" as its own status in the list (MX-10).
3. More memory for the worker, and a restart policy that is tested (MX-17).
4. A supervised pilot: 20 to 30 real applications by consenting candidates, each outcome recorded.
