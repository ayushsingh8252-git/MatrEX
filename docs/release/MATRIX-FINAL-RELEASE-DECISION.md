# MATRIX release decision, 24 December 2026 (recovery and beta pass)

This replaces the decision of 23 December (verdict BLOCKED). It comes from the "end-to-end production recovery, release and student beta execution" pass. The evidence is in the nine companion documents in this folder.

## Release level: **LEVEL 1, DEVELOPMENT ONLY**

> Local application works, but production is unavailable.

**Why Level 1:**
- MATRIX works on this machine's test stacks: 18 suites, 1,510 checks, 0 failed, and CI is green on PR #3 (`PRODUCTION-DEPLOYMENT-REPORT.md` §2).
- Production (matrix.ayushships.in) hasn't answered since at least 04:00 UTC on 23 December, last re-checked 17:21 UTC on 24 December.

**Why not Level 2 (demo ready):** no production demo works, because nothing answers. A frontend-only copy does answer, on Vercel at `matr-ex-ayush.vercel.app`. It shows the landing page and says the server isn't connected, so nobody can sign in. That isn't a demo of MATRIX (`PRODUCTION-DEPLOYMENT-REPORT.md` §6).

**Why not Level 3 (controlled student beta ready):** every Level 3 condition is unmet in production:

| Condition | In the code | Operational |
|---|---|---|
| Production | `final-release`, tested | **No**: unreachable; runs old code if it runs |
| Security | Fixes through SA-08 | **No**: not deployed. The Groq key is being spent by something unknown |
| Monitoring | Alerts, host checks, the uptime workflow | **No**: no outside monitor, no alert channel |
| Invitations | Invite links, invite-only sign-up | **No**: not deployed, no students named |
| Supervised workflows | Approval, Submit once, stops, history | **No**: 0 real submissions; needs consenting students |

## Scores (out of 10)

The targets were 9 in each area. **None is met**, and none was assigned for appearance.

| Area | 23 Dec | Now | Evidence | Gap to 9 |
|---|---|---|---|---|
| Engineering | 7 | **7** | Two more defects found and fixed with tests that fail without them: FX-31 (backups would fail every night on production's IAM role) and FX-32 (Keka pages half-loaded read as "no form"). Operator controls built with tests: Rust 234/234, ops-e2e 83/83, backups 23/23. Full suite 1,510 checks, 0 failed; CI green. The walkthrough found one inconsistency, the invite date, fixed in `c15e295` | Not deployed. Each pass still finds defects the last one missed (FX-31, FX-32) |
| Security | 6 | **6** | Six findings fixed (`SECURITY-AUDIT.md` SA-03 to SA-08): invite links stored as hashes, emergency stops, a global AI cap, sign-in anomaly alerts. No secret in Git; 0 known vulnerable dependencies | **SA-01:** the Groq key keeps being spent outside this machine, about 48 requests overnight while it was off. **SA-02:** production runs code without CSRF, CSP or the closed beta. No outside penetration test, no legal review |
| Reliability | 5 | **5** | Restore measured on test stacks: empty stack to a healthy MATRIX from a dump in 28.6 s, rows identical. Emergency stops survive a restart. The breaker stops calls to a failing provider | Production has been down for 37+ hours, with no one alerted and no proven backup. One instance |
| AI | 4 | **4** | Controls complete: timeouts, one bounded retry, quota pause, breaker, daily allowance, stop, optional fallback, usage tracking, health. Guards hold against a lying model (`AI-PRODUCTION-READINESS.md` §4) | **The real model has never been measured**: the key is at 0 and the free tier can't carry a beta |
| ATS | 5 | **5** | 9 platforms Partially supported, 5 Browser-assisted, 2 Blocked, 1 Untested (`ATS-COMPATIBILITY-REPORT.md`). Keka diagnosed (the test machine's network, likely) and fixed (FX-32): 4/4 live, read-only | **0 Verified**: no real submission, which needs your authorization and consenting students |
| Student readiness | 4 | **4** | Invite links with clear messages on the sign-up page, an operator's guide (`STUDENT-BETA-OPERATIONS.md`), student guide updated | Nothing is running for students. No admin page (curl only). No in-app consent record for real submissions |

## Completion

**8.5 of 13 phases (65%).**
- A phase counts 1 if everything it asks that doesn't need you is done.
- It counts 0.5 if part is done and the rest is blocked on you.
- It counts 0 if it couldn't start.

| Phase | Credit | |
|---|---|---|
| 1 Release audit and secret scan | 1 | `RELEASE-PREPARATION-REPORT.md` |
| 2 Push, PR, tests, CI, advisories | 1 | PR #3; full suite; CI green; 0 vulnerabilities. The merge is yours |
| 3 Production recovery | 0.5 | Diagnosed from outside; recovery needs AWS access |
| 4 Groq security and AI | 0.5 | Architecture and evaluation suite done; key revocation needs your authorization; live evaluation blocked by quota |
| 5 Security audit | 1 | `SECURITY-AUDIT.md` |
| 6 Backup and DR | 0.5 | Measured on test stacks; production's backups unknown |
| 7 External monitoring | 0.5 | Workflow and setup prepared; needs your account, alert channel and the merge |
| 8 ATS verification | 0.5 | Classified; Keka fixed; real submission needs consent |
| 9 Closed beta controls | 1 | Built and tested |
| 10 UX walkthrough | 1 | The new screens checked in Chromium, 9/9, with one inconsistency found and fixed (`PRODUCTION-DEPLOYMENT-REPORT.md` §2.3); the operator's path in `STUDENT-BETA-OPERATIONS.md`. The rest of a student's path was walked only by the end-to-end suites, on mock employers |
| 11 Deployment | 0 | Preconditions unmet (`PRODUCTION-DEPLOYMENT-REPORT.md` §3) |
| 12 Controlled beta validation | 0 | Needs production and students |
| 13 Final scoring | 1 | This document |

## What only you can do, in order

1. **Get production back.** AWS console (ap-southeast-2) → EC2: instance state, status checks, Elastic IP, security group. Or give this machine a working AWS profile (`PRODUCTION-RECOVERY-REPORT.md` §3).
2. **Take a backup the moment you're in**, before anything else (`DISASTER-RECOVERY-REPORT.md` §4).
3. **Decide on the Groq key:**
   - check its usage in the Groq console;
   - authorize a new production-only key;
   - then revoke the old one (`SECURITY-AUDIT.md` §3). Revoking first would cut off production's AI help if production is the consumer;
   - also decide: a paid tier, or the beta with AI help off.
4. **Review and merge PR #3**, then authorize the deploy (`FINAL-DEPLOYMENT-RUNBOOK.md`). Update the backup role's S3 permissions first. The merge will probably also republish the frontend-only Vercel site. Check that project's production branch, and decide whether the site should stay (`PRODUCTION-DEPLOYMENT-REPORT.md` §6).
5. **Give an alert channel** (a webhook or a Telegram chat id) and create the UptimeRobot monitor.
6. **Name the 3–5 students**, with their written consent for supervised real applications. Then the beta validation (brief, Phase 12) can start.

## Deployment status

Not deployed. Production was last inspected on 19 December 2026: commit `3b40888`, migrations 1–30. It has been unreachable since at least 04:00 UTC on 23 December 2026. Record the deployed commit and time here when it happens.
