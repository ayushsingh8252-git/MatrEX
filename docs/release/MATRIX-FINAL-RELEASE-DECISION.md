# MATRIX final release decision, 23 December 2026

## Verdict

**2. DEMO READY** today.

**3. CONTROLLED STUDENT BETA READY** once launch blockers 1–5 below are done. They need your authorization, credentials or decisions; no more engineering is required to start a supervised beta.

Why not level 3 now:
- Nothing from this release runs in production yet. The server has no CSRF guard, no script CSP and no closed-beta sign-up. It also has no backup schedule and no alerting.
- The AI has not been measured with the real model: Groq's free quota ran out.
- No application has been submitted to a real employer on any platform.

The code on `final-release` meets every acceptance gate that the repository can meet (`FINAL-PRODUCTION-READINESS.md` §1).

Why not level 4 or 5:
- There are 0 confirmed real submissions, and no ATS is production-supported.
- The security review is internal only, and the privacy notice has had no legal review.
- Operations rely on a single server.

## Scores (out of 10)

| Area | Score | Evidence | Limits |
|---|---|---|---|
| Engineering completeness | **7** | Every repository task done; 22 defects fixed (FX-01 to FX-22, the P0 and P1 included). Every behavioural fix has a regression test except FX-06, checked by code review; copy fixes are checked by the build. Branches integrated; docs complete | Not deployed; live AI and real applications pending |
| ATS compatibility | **5** | 9 platforms reach and fill live forms (Greenhouse, Lever, Ashby, Workable, Keka, Teamtailor, Breezy, JazzHR, Recruitee). Jobvite's consent step, SmartRecruiters' French Apply and Recruitee's late Apply were fixed and verified live. Honest hand-offs for the rest | 0 real submissions. Bot checks block SmartRecruiters, Workday and SuccessFactors. Forms behind Jobvite's consent and Taleo's sign-in never seen. BambooHR untested |
| AI reliability | **5** | Guards held against a deliberately lying model (19/19); facts never drafted; planted instructions refused; label guard gap fixed; safe fallbacks when the provider fails | Real-model quality unmeasured (BLOCKED); a free quota of 100 requests a day would throttle a beta |
| Application execution reliability | **7** | Approval enforced on the server; Submit at most once; unknown outcomes never retried; leases and stale-run recovery; atomic status. All tested end to end on fixtures | Never exercised against a real employer; one browser task at a time |
| Security and privacy | **7** | CSRF, CSP, session revocation, closed-beta sign-up; isolation 65/65; SSRF egress 118/0; constant-time tokens; no student data in alerts | Internal review only; no email verification or MFA; data hosted outside India; privacy notice not legally reviewed; production lacks the fixes until deployed |
| Testing | **8** | 17 suites in `test-all.sh` on the final code commit, 1,402 checks, 0 failed; fixtures built from live markup; fixes checked by reverting them; live tests kept separate and read-only | No live AI run, no real submission, no concurrent-browser test; a hung worker not injected |
| Operations | **5** | Alerts, worker health check, memory caps, verified backups, host health check, cron installer: each tested by breaking things on a local stack | Nothing installed on the server; no real alert channel; single instance; S3 copy unverified |
| Student client readiness | **6** | Onboarding guide, privacy page, in-app feedback with replies, clear outcome states, sign out everywhere, export and delete | Not deployed; the extension installs in Developer mode; email sending off; AI quota |

## Answers

| Question | Answer |
|---|---|
| Can students register and securely manage their profiles? | **Yes** (password or Google; Argon2; hashed sessions; CSRF guard; sign out everywhere; isolation tested). A closed-beta list limits sign-ups once set. Emails are not verified |
| Can they discover jobs? | **Yes**: discovery from company pages and ATS boards, a directory covering six states, matching, Apply Anywhere for pasted links |
| Can MATRIX read supported ATS listings? | **Yes, on 13 platforms**, verified live on 52 of 53 open postings (22 Dec); closed postings refused |
| Can it prepare applications? | **Yes**: answers from the profile, questions for what it doesn't know, a cover letter or email, all held for approval |
| Can it generate grounded answers? | **With the guards, yes against a lying model**: facts come only from the profile, invented skills and numbers are refused. **Real-model grounding is unmeasured** (BLOCKED) |
| Can it detect and fill supported forms? | **Yes, partially**, on 9 platforms live (network cut before filling); employer-specific questions are left to the student |
| Can it upload resumes? | **It gives the file to the form's file box** (3/3 live this pass, more on 22 Dec); whether the employer accepted it is known only on some forms |
| Can it navigate multi-step forms? | **Fixture-tested only** (SmartRecruiters-style); no live multi-step form completed |
| Can it pause for missing information? | **Yes**: missing answers, sign-ins, consent steps, captchas and robot checks all stop the run and hand over, tested on fixtures and live |
| Can students approve submissions? | **Yes, and nothing is submitted without approval**: enforced on the server and tested |
| Can it verify employer outcomes? | **Only from the employer's page or the student's confirmation**; tested on mock employers; never against a real one |
| What ATS platforms are genuinely supported? | **Partially supported** (supervised, student approves, employer questions are theirs): Greenhouse, Lever, Ashby, Workable, Keka, Teamtailor, Breezy HR, JazzHR, Recruitee. **None production-supported** |
| What still requires manual assistance? | Workday, iCIMS, Taleo, SuccessFactors and Google Forms (accounts), Jobvite (consent step), SmartRecruiters (bot check), every captcha and robot check, employer-specific questions, and confirming outcomes the page didn't confirm |
| Is it safe to invite 5–10 real students? | **Not on today's production.** **Yes after blockers 1–5**, with you supervising the first applications |
| Is a paid pilot justified? | **No.** It first needs confirmed real submissions, a measured AI, a legal review of the privacy notice and a hosting decision |
| What exact actions remain for me? | Below |

## Launch blockers and your actions

1. **Authorize the production deployment** of `final-release` (merge to `main` via a pull request, then `FINAL-DEPLOYMENT-RUNBOOK.md`).
2. **On the server, after deploying:** run `deploy/backup.sh`, `deploy/verify-backup.sh` and `deploy/install-ops-cron.sh`. Check the next morning's backup and its S3 copy (the IAM role for `BACKUP_BUCKET`).
3. **Give an alert channel**: a webhook URL, or a Telegram chat id for the existing bot.
4. **Give the invited students' emails** (or their college's domain) for `SIGNUP_ALLOWED_EMAILS`.
5. **Decide the AI plan**: Groq's paid tier, or a beta with AI help off. Then the live AI evaluation can run.
6. **Approve supervised real applications**: the plan in `FINAL-ATS-COMPATIBILITY.md` §5, starting with Greenhouse, Lever and Ashby, with each student's consent.
7. Before a paid pilot:
   - SMTP credentials for "Send it for me";
   - a legal review of the privacy notice and a grievance contact;
   - the hosting-region decision (Sydney or Mumbai);
   - an independent penetration test.

## Deployment status

Not deployed. Production was last inspected on 19 December 2026 (`3b40888`, migrations 1–30). Record the deployed commit here when it happens.
