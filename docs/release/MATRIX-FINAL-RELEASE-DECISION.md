# MATRIX release decision, 23 December 2026 (beta hardening pass)

This replaces the decision written earlier on 23 December ("demo ready"). It comes from the beta-hardening pass:

- a fresh audit of `final-release`, which treated the earlier report as claims to check, not as evidence;
- eight more fixes (FX-23 to FX-30);
- live, read-only checks of production, the AI provider and 22 employer postings on 11 platforms (0 submitted).

## Verdict: **BLOCKED**

On its own, the code on `final-release` would be **ready with documented restrictions** for 5–10 supervised students. A beta still can't start, for reasons no code change can fix:

1. **Production doesn't answer.** matrix.ayushships.in (54.252.179.150) didn't answer on HTTPS, HTTP or SSH at 04:00 or at 15:02 UTC on 23 December. Both this machine and an outside fetcher timed out.
   - This machine's AWS credentials are invalid (`InvalidClientTokenId`), so I couldn't see whether the instance is stopped, full or firewalled.
   - Nobody was alerted. There is no outside uptime monitor, and the health check runs on the server itself.
2. **Deploying needs your authorization**, and working access: an SSH key the server accepts and an open port, or valid AWS credentials.
3. **The AI has no quota.** The configured Groq key had 0 of its 100 daily requests left at 15:00 UTC. This machine had been asleep for the previous 7 hours, so something else is spending the key: production, or another copy of it. The live AI evaluation is **BLOCKED**.
4. **No real application has been submitted.** That needs your authorization and each student's consent.

Why not the other verdicts:
- **Not "NOT READY".** Every defect found in this pass is fixed and tested except Keka's undiagnosed 0/2. That one is contained by sending Keka through the extension until it is re-checked. No open engineering defect blocks a supervised beta.
- **Not "READY WITH DOCUMENTED RESTRICTIONS".** There is nothing running that students could use.

## Fixed in this pass

| ID | What was wrong | Severity | Fix |
|---|---|---|---|
| FX-26 | Telegram created accounts from any shared phone number, so the closed-beta list (`SIGNUP_ALLOWED_EMAILS`) could be bypassed through the bot | P1 | In a closed beta, Telegram only connects existing accounts. Paused accounts are refused there too |
| FX-25 | Yes/no questions that mention "current employer" or "current location" were filled with the student's company or city (live, GitLab's Greenhouse form). Because they counted as answered, readiness didn't list them as missing | P1 | A yes/no question now takes only a yes/no answer, in both the form filler and the AI label guard. Re-probed live: those questions are now left for the student |
| FX-23 | With the AI quota used up, every AI call waited up to 8 s and then tried again. Students were told to "try again in a minute" when the real wait was hours, and nobody was alerted | P2 | A used-up quota pauses AI help until it resets. Students are told the real wait, and the operator gets an `ai_quota` alert |
| FX-24 | An account could be deleted but not paused | P2 | Migration 0038; `GET /api/admin/users`, `POST /api/admin/users/{id}/suspend` and `…/resume`. Pausing ends sessions, the extension and the Telegram link, and refuses sign-in by password, Google and Telegram |
| FX-27 | The S3 copy of the backups was never read back, and a truncated upload passed as a success | P2 | `backup.sh` compares the S3 size with the local file. `verify-backup.sh` restores the newest S3 copy too (`--from-s3` for S3 only). The health check alerts when no S3 copy has been checked for 8 days |
| FX-28 | When an application was sent, the run was marked done before the application was marked "Submitted", in two steps. A check in between saw them disagree (the full suite did, once), and a crash in between would have left them disagreeing | P2 | One transaction for both, on all three paths that send or confirm an application |
| FX-29 | A damaged backup that reads as an empty one passed the restore step, and the check then stopped without recording a failure | P2 | The dump must contain MATRIX's tables; any early stop is recorded and alerted |
| FX-30 | SmartRecruiters' bot check (DataDome's "enable JS" page) was reported as "no form" (live) | P3 | Reported as a bot check and handed to the student; nothing bypassed |

Details, files and tests are in `FINAL-ENGINEERING-REPORT.md` §4. There is one new migration, `0038_account_suspension.sql`: two nullable columns, nothing removed. FX-28 and FX-29 were found by this pass's own full runs, not by students.

## Scores (out of 10)

| Area | Score | What it rests on | What holds it back |
|---|---|---|---|
| Engineering | **7** | 30 defects fixed. Every behavioural fix has a regression test except FX-06, which was checked by code review; full suite on the final code (§ Tests); migrations additive and transactional | This pass found two P1s (FX-25, FX-26) and two older P2s (FX-28, FX-29) that the earlier "final" pass missed, so more may remain. Not deployed |
| Security | **6** | CSRF, CSP, sign out everywhere, a closed beta on every sign-up path (now including Telegram), account pausing, isolation 65/65, SSRF egress 118/0 | Production runs the 19 December code without those fixes, if it runs at all. Something unknown is spending the Groq key, so it may have leaked. No email verification, MFA or outside penetration test. Privacy notice not legally reviewed |
| Reliability | **5** | Submit once, leases, stale-run recovery and unknown outcomes are tested. Backups and their S3 copy are restore-checked by a test, with S3 played by a stand-in | Production went down and nobody knew. Nothing is installed on the server. Real S3 and its IAM role are untested. One instance |
| AI | **4** | The guards held against a model that lies on purpose (19/19). A used-up quota is now handled honestly (FX-23) | The real model has never been measured. The free tier (100 requests a day for everyone) can't carry a beta, and something else is using it up |
| ATS | **5** | This pass re-probed 22 live postings on 11 platforms, read-only, 0 submitted. Greenhouse, Lever and Ashby reached 9 of 9 (Ashby 3 of 3 ready); Workable, Teamtailor, Breezy, JazzHR and Recruitee filled where reached; Jobvite's consent step was handed over | 0 real submissions. Greenhouse and Lever always leave employer questions to the student (0 of 6 ready). **Keka failed 0/2 (4/4 the day before), not diagnosed.** FX-25 and FX-30 show live forms still turn up wrong results |
| Student readiness | **4** | Onboarding guide, privacy page, in-app feedback, export and delete, daily limits, account pausing | Nothing is running for students. The extension installs in Developer mode. Email sending is off. No AI quota |

None of these is 9. Getting there needs a running, monitored production; a measured real model on a paid tier; and confirmed real submissions on at least Greenhouse, Lever and Ashby.

## Tests

On the final code: **18 suites, 1,458 checks, 0 failed**, plus the run's own isolation check. That covers 225 Rust tests, isolation 65/65, egress 118/0, cloud browser 91/91, operations 49/49 (Telegram closed beta and pausing included) and backups 21/21 (S3 played by a stand-in). Details are in `FINAL-ENGINEERING-REPORT.md` §5.

Getting there took this pass's runs through five failures, all fixed:
- the FX-28 race;
- the FX-29 backup hole;
- three faults in my own tests and scripts: a wrong expectation, the operations test never exiting after it passed, and an editing slip that broke `verify-backup.sh`'s container name.

The operations and backup suites were rerun after the last fix rather than the whole suite. FX-30 came after the full run, so only its suite was rerun: ATS regression, 229/0. §5 says exactly what ran on what.

## Once unblocked: the beta's restrictions

- Supervised: you watch every application until it is confirmed, starting with Greenhouse, Lever and Ashby (`FINAL-ATS-COMPATIBILITY.md` §5).
- AI help stays off unless there is a paid tier. On the free tier it pauses for everyone once 100 requests are used, and students are told so.
- Employer-specific questions are always the student's to answer, and nothing is submitted without their approval.
- Platforms that need the candidate's own account (Workday, iCIMS, Taleo, SuccessFactors, Google Forms) or that block automation (SmartRecruiters) are handed to the student.
- Keka is re-checked live before any student relies on it: it failed 0/2 on 23 December. Until then, Keka applications go through the extension in the student's own browser.
- No "Send it for me" email until SMTP is configured.

## Actions that need you

Each of these is outside the repository and needs your decision or access:

1. **Find out why production is down.** In the AWS console, open the instance: check its state, its status checks and the security group's inbound rules for 22 and 443. Alternatively, give this machine valid AWS credentials or SSH access.
2. **Add an outside uptime monitor** on `https://matrix.ayushships.in/api/health`, for example UptimeRobot (`deploy/EC2.md`). The health check inside the server can't report the server itself being down.
3. **Authorize deploying `final-release`**: a pull request to `main`, then `FINAL-DEPLOYMENT-RUNBOOK.md`. That includes migrations 31–38, which are additive. Migrations 1–30 are byte-identical to production's, so sqlx's checksum check passes.
4. **Find what is spending the Groq key.** If it isn't production, rotate the key, because it may have leaked. Then decide on Groq's paid tier, or run the beta with AI help off, and let the live AI evaluation run.
5. **Give an alert channel**: a webhook URL, or a Telegram chat id for the existing bot.
6. **Give the invited students' emails**, or their college's domain, for `SIGNUP_ALLOWED_EMAILS`.
7. **After deploying, on the server:** run `deploy/backup.sh`, `deploy/verify-backup.sh --from-s3` and `deploy/install-ops-cron.sh`. These prove the real S3 bucket and its IAM role.
8. **Authorize the supervised real applications**, with each student's written consent.
9. Before a paid pilot:
   - a legal review of the privacy notice, with a grievance contact;
   - the hosting-region decision;
   - an outside penetration test;
   - SMTP credentials;
   - email verification.

## Deployment status

Not deployed. Production has been unreachable since at least 04:00 UTC on 23 December 2026. It was last inspected on 19 December 2026: commit `3b40888`, migrations 1–30. Record the deployed commit and time here when it happens.
