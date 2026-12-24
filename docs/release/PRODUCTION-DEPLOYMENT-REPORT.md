# Production deployment report

**Status: NOT DEPLOYED.**
- Production (matrix.ayushships.in) doesn't answer.
- Nothing was deployed, migrated, restarted or changed on it.
- Five of the brief's eight preconditions for deploying are unmet, and none of them can be met from the repository (§3).

## 1. What would be deployed

Branch `final-release`, pull request **#3** (https://github.com/ayushsingh8252-git/MatrEX/pull/3), open, not merged. `main` is at `89e3537`. The PR was opened with the nine commits in `RELEASE-PREPARATION-REPORT.md` §1. This pass added:

| Commit | Subject |
|---|---|
| `497294f` | Backups: say which S3 permission is missing; least-privilege role (FX-31) |
| `f3b3942` | A page whose own scripts were lost on the way is reloaded once (FX-32) |
| `d5edbc0` | AI evaluation: precision, recall, consistency, and yes/no questions |
| `d13ff0f` | Beta controls: invite links, emergency stops, AI allowance and breaker (migration 0039) |
| `d192d87` | Outside uptime check every 10 minutes, from GitHub's machines |
| `c15e295` | Invite page gives the date the way the rest of MATRIX does (found by the walkthrough, §2.3) |

Then the release documents. The documents' commit comes after the code and changes no code.

**Migrations:**
- Production was last seen at 30.
- This branch adds 31–39, all additive. 0039 creates two tables, `beta_invites` and `ops_switches`, and touches no existing one.
- 1–30 are byte-identical to production's.

**New settings, needed in production's `.env`:**
- `SIGNUP_INVITE_ONLY=true`;
- `AI_DAILY_REQUESTS`;
- a new production-only `GROQ_API_KEY`.

**And on AWS:** the backup role needs `s3:ListBucket` and `s3:GetObject` (`FINAL-DEPLOYMENT-RUNBOOK.md` §0 and §2).

## 2. Tests and CI

All of these ran on test stacks on this machine or on GitHub's machines. None touched production.

### 2.1 Full local suite (`test-all.sh`) on `d192d87`

The one later code commit, `c15e295`, changes one line of `src/pages/Login.tsx` and adds a standalone script. It was checked by the web build and typecheck, by the walkthrough in §2.3 (9/9) and by CI (§2.2). The full suite was not rerun for it.

The suite ran from a clean detached worktree of `d192d87`, 16:27:22–17:00:08 UTC on 24 December (33 minutes), on an otherwise idle machine. Exit 0, **0 failed**.

| Suite | Result |
|---|---|
| Rust unit tests | 234 passed, 0 failed |
| Web build and typecheck | PASS |
| Form filler fixtures | 107 checks, 0 failed, 0 known gaps |
| Host health check (`deploy/healthcheck.sh`) | 15/15 |
| Browser egress security | 118 passed, 0 failed |
| ATS regression (vendor mocks) | 234 passed, 0 failed (includes FX-32) |
| API smoke | 119/119 |
| Student isolation | 65/65 |
| Web headers and CSP (built app, Chromium) | 37/37 |
| Cloud browser end to end | 91/91 |
| AI email drafts end to end | 35/35 |
| Extension end to end | 45/45 |
| Limits end to end | 20/20 |
| Apply Anywhere end to end | 78 passed, 0 failed |
| Reliability end to end | 75/75 |
| Feature smoke | 131 passed, 0 failed |
| Operations alerts end to end | 83/83 (includes invites, emergency stops, an API restart keeping a stop, the AI allowance) |
| Backups: dump, S3 copy, restore checks | 23/23 (includes the FX-31 missing-permission case) |
| Isolation: no crawl, no readiness check of real forms | PASS |

That is **1,510 counted checks**, plus the build and the isolation check.

**One honest caveat.** An earlier full run, on `75a9602` on 23 December, failed 2 of 75 reliability checks: "every company checked, each job counted once" and "ready forms are ready". The machine was running cargo builds and live ATS probes at the same time. The readiness audit left one company `not_checked` inside its 180-second window. The same checks passed 75/75 on the idle run above. That points to load, not a bug, but the check is timing-sensitive, and on a loaded production server the readiness audit could also take longer than 180 seconds. In the beta, watch for companies left `not_checked` in the readiness report.

### 2.2 CI (GitHub Actions) on `d192d87`

| Run | Event | Result |
|---|---|---|
| 51624737758 | push | success, 16:27–16:38 UTC |
| 51624745479 | pull_request (#3) | success, 16:27–16:39 UTC |

All five jobs succeeded:

| Job | Time |
|---|---|
| API tests, advisories and migrations | 265 s |
| Browser security and ATS regression (offline) | 329 s |
| Frontend build and form-filler fixtures | 18 s |
| Cloud browser and Apply Anywhere end to end | 463 s |
| API smoke on a clean stack | 286 s |

The new uptime workflow (`.github/workflows/uptime.yml`) has not run: GitHub only runs scheduled workflows from the default branch, so it starts once PR #3 is merged.

CI runs again on every push. The later pushes (`c15e295` and the documents) change no code that CI tests beyond that one line, and their results are on PR #3.

Earlier scans on this branch: gitleaks found no real secrets; `npm audit` found 0 vulnerabilities; `cargo audit` 0.23.0 found 0 vulnerabilities and 5 warnings (`RELEASE-PREPARATION-REPORT.md`).

### 2.3 Walkthrough and AI evaluation on a test stack

**UX walkthrough (brief, Phase 10): 9/9 checks passed on `c15e295`.** The run used `scripts/ux-beta-e2e.mjs`: the built web app in Chromium against an invite-only API with a test admin token, at 1280 px and on a 375 px phone. Screenshots were checked by eye as well as by the script. They are kept, untracked, in `docs/release/evidence/ux/`.

The first run, on `d192d87`, passed its 8 checks. The screenshots, though, showed the invite ending "until 12/31/2026": the browser's US date format, while every other date in MATRIX reads "31 Dec 2026". A student in India could read 01/02/2027 as 1 February. `c15e295` fixed it. Check 1b, added then, rejects a numeric date.

| # | Check | Result |
|---|---|---|
| 1 | The invite link says whom it is for and when it ends ("You're invited as … This link works once, until 31 Dec 2026.") | Pass |
| 1b | The date is written out ("until 31 Dec 2026"), as elsewhere in MATRIX | Pass. Added after the first run, whose screenshots showed "12/31/2026" |
| 2 | The email is filled in from the link and locked | Pass |
| 3 | Signing up from the link lands in the app | Pass |
| 4 | With the AI stop on, the assistant shows "Off" and says the team has turned AI help off and everything else works | Pass |
| 5 | A used link says "expired or was already used. Ask the MATRIX team for a new one." | Pass |
| 6 | Sign-up without a link explains the closed beta and how to get a link | Pass |
| 7 | On a 375 px phone the invite page fits with no sideways scrolling | Pass |
| 8 | No uncaught script errors on any of these pages | Pass |

The "Demo mode" badge in the screenshots is expected on a test stack: it shows when the job catalog has no crawled jobs, and the test stack doesn't crawl.

The walkthrough covers the new beta screens only. The rest of a student's path (profile, resume, discovery, preparing and approving an application, history) is covered by the end-to-end suites in §2.1 on mock employers, not by a person. Phase 12 is the real check of that path, and it hasn't happened.

**AI evaluation, mock provider (`scripts/ai-eval.mjs`): 20/20 checks passed.** This tests MATRIX's handling of model answers, not the real model's accuracy. Figures and the method for measuring the real model are in `AI-PRODUCTION-READINESS.md` §4 and §5. The real-model run is BLOCKED: the only configured Groq key has no requests left (`SECURITY-AUDIT.md` SA-01).

## 3. Preconditions (brief, Phase 11)

| Precondition | Status | Evidence or blocker |
|---|---|---|
| PR reviewed | **Not met** | PR #3 has had no review. You decide the merge |
| Required tests pass | **Met** | §2: 1,510 checks, 0 failed, on `d192d87`; CI green on push and on the PR. The real-model AI evaluation is blocked by Groq quota |
| Production access verified | **Not met** | No TCP answer on 22, 80 or 443 since 04:00 UTC on 23 December, last re-checked 17:21 UTC on 24 December. This machine's AWS credentials are invalid (`PRODUCTION-RECOVERY-REPORT.md`) |
| Production backup verified | **Not met** | No backup cron on 19 December; nothing reachable since (`DISASTER-RECOVERY-REPORT.md`) |
| Migration safety confirmed | **Met (by analysis)** | 31–39 additive; 1–30 identical to production's. Rolling back needs the pre-deploy dump (the old binary refuses unknown migrations) |
| New Groq key configured | **Not met** | Needs your Groq console. The current key is spent by something unknown (`SECURITY-AUDIT.md` SA-01) |
| Rollback procedure tested or documented | **Documented**; restore measured on test stacks | `FINAL-DEPLOYMENT-RUNBOOK.md` §6; `DISASTER-RECOVERY-REPORT.md` §3 and §5 |
| Owner authorizes deployment | **Not given** | — |

## 4. Deployment sequence status

None of the 16 steps (brief, Phase 11) was performed: step 1 needs the merge decision, and step 2 needs production access. The runbook has the commands for every step, with each step's check.

## 5. Production status

| Check (24 Dec, 17:21 UTC) | Result |
|---|---|
| DNS | `matrix.ayushships.in` → `54.252.179.150` |
| `/api/health` | No connection |
| Deployed version | Unknown. Last seen `3b40888` on 19 December |
| External monitoring | Not active (`MONITORING-AND-ALERTING.md`). The uptime workflow starts once merged |

## 6. The Vercel frontend: deployed automatically on every push

This was found late in the pass, through the Vercel bot's comment on PR #3. None of the other documents covered it before.

- **What it is.** A Vercel project, `matr-ex-ayush`, connected to the repository. `vercel.json` (commit `00a35ef`, 5 December: "Prepare frontend for Vercel deploy without the API") builds the web app alone, with no API.
- **Every push builds a preview.** That includes this pass's pushes to `final-release`; `03815ee` was built at 17:24 UTC on 24 December. The previews redirect to Vercel's sign-in, so they aren't public. I didn't set this up and didn't change it. It is the repository's existing integration.
- **The public site** is `https://matr-ex-ayush.vercel.app` (checked 17:25 UTC on 24 December, read-only). It answers 200 with MATRIX's landing page. `/api/*` gives 404. The login page says "Accounts aren't live on this preview yet. The MATRIX server isn't connected, so sign-up and login are unavailable for now." Nobody can sign in, so it isn't a working demo of MATRIX.
- **Merging PR #3 will very likely publish this branch's frontend there**, if `main` is the project's production branch, as it is by default. I can't see the project's settings. That should be harmless without an API. With no server connected, the login page skips the invite lookup (`src/pages/Login.tsx`), so an invite link opened there shows only "the MATRIX server isn't connected". But it is a second public deployment that the merge changes. Decide whether that site should stay up.
- **It isn't in the rollback plan or the monitoring.** Roll it back from Vercel's dashboard (promote the previous deployment) if needed.

