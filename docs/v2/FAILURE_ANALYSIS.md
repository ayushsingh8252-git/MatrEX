# Failure analysis

What failed, why, and what was done. Sources: the December 2026 audit and the runs in LIVE_TEST_RESULTS.md.

## Defects found and fixed in this work

| # | Defect | Severity | Root cause | Fix | Proof |
|---|---|---|---|---|---|
| 1 | Browser could reach internal addresses through redirects, WebSockets, mapped/NAT64/6to4 IPv6, or DNS rebinding (MX-01, MX-30) | Critical | DNS checked apart from the connection; `route()` doesn't see every request; an incomplete IPv6 list | Local egress proxy that resolves, checks every address and connects to the one checked | 114 checks, plus a control showing rebinding works without it |
| 2 | Personal-fact questions reached the AI, and invented facts passed the check (MX-02, MX-03) | Critical | A block-list gate; one blob of candidate + job text compared by substring | Allow-list gate; grounded claim check against the candidate's facts only | Every audit case refused |
| 3 | Email off with the real `.env` (MX-04) | High | Code read `SMTP_URL/FROM`; `.env` has `SMTP_HOST/PORT/USER/PASSWORD` | Both forms accepted; half a setup stops start-up | 7 unit tests |
| 4 | SMTP acceptance was the only signal (MX-10) | High | No Message-ID, no bounce path | Message-ID, delivery states, `bounced`, webhook | Live webhook checks |
| 5 | Runs stuck in "Preparing" forever (MX-12) | Medium | Work lived only in an in-process task | Sweeper: resume twice, then end | Live, both branches |
| 6 | Emergency contact got the candidate's phone (MX-13) | High (wrong data sent) | "contact number" rule, `tel` fallback, AI mapping | "Someone else" guard on all three paths | 8 checks that fail without it |
| 7 | Hostile label steered AI to the salary field (MX-14) | Medium | AI choice trusted within allowed keys | Instruction-like labels never sent; sensitive keys must match the label's topic | Unit test with the audit's label |
| 8 | Lost browser after Submit: run handed over while its submission stayed `submitting` (found today) | High | Two statements; a crash between them leaves it stuck | One atomic statement | reliability-e2e 61/61 |
| 9 | Egress proxy never finished closing (found today) | Low | Open tunnels kept the server alive | Sockets destroyed on close | egress-e2e completes |
| 10 | False "nothing submitted" notice (MX-11) | Medium | Text from before submission existed | Accurate notice; per-application delivery badge | Build |

## Failure classes that remain (from the audit's live dry runs, 53 pages)

| Class | Code | Share of the 53 | Why | What would change it |
|---|---|---|---|---|
| Robot check left | CAPTCHA_REQUIRED | most Keka and custom pages | Only a person may pass it | Live view hand-over (mock-tested only) |
| Company questions | ANSWER_NOT_AVAILABLE | Workable (4/4), Aubergine, Apexon, Inferenz | Questions only the candidate can answer | Ask once, reuse with permission (exists) |
| Sign-in walls | LOGIN_REQUIRED | AIS, Google Forms, Workday | The candidate's own account | Email route where the company publishes one |
| No form reached | FORM_NOT_REACHED | Workday (2/2) | Multi-step wizard, account | Workday adapter, Phase 3 |
| Upload not confirmed | RESUME_UPLOAD_FAILED (unverified) | 22 of 47 pages | Network cut hid the form's response | Adapter-level upload verification, Phase 6 |

No failure class can yet be measured as a rate on real submissions: there are none.

## Remaining weak points in the new checks

- The grounded fact check is rule-based. It errs toward refusing, which sends the question to the candidate or uses the template. That costs some AI drafts, and the rate isn't measured on real data yet.
- The webhook counts a "delivered" report that arrives after a bounce as `unknownMessage`, a cosmetic miscount in its reply.
