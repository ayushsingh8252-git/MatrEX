# Known limitations: MATRIX `final-release`, 23 December 2026

Everything here is known and is either handled visibly (the student is told, and nothing is sent) or waiting on an action outside the repository. None of it fails silently. Severity: **High** limits the beta's value or safety and needs a decision; **Medium** is a visible gap; **Low** is cosmetic or rare.

## Blocked on you (credentials, approval or a business decision)

| # | Limitation | Severity | What unblocks it |
|---|---|---|---|
| B0 | **Production doesn't answer.** HTTPS, HTTP and SSH to 54.252.179.150 all timed out at 04:00 and 15:02 UTC on 23 December, from this machine and from outside. This machine's AWS credentials are invalid, so the cause is unknown. No alert went anywhere: there is no outside uptime monitor. | High | You: the AWS console (instance state, status checks, security group), then an uptime monitor (`FINAL-DEPLOYMENT-RUNBOOK.md`, "Before anything") |
| B1 | When last seen, production ran the 19 December build (`3b40888`, migrations 1–30). None of this release is deployed: no CSRF guard, no CSP, no alerts, no closed-beta sign-up (web or Telegram), no account pausing, no feedback, and the Argon2 memory fix missing. | High | Your authorization to deploy `final-release` (runbook: `FINAL-DEPLOYMENT-RUNBOOK.md`) |
| B2 | No backup runs on the server (no cron on 19 December). The scripts, the S3 copy and its restore are tested locally with an S3 stand-in (backup-e2e). The real bucket and its IAM role are not verified. | High | After the deploy: `deploy/verify-backup.sh --from-s3` on the server, then `deploy/install-ops-cron.sh` |
| B3 | Alerts have no real channel. Delivery is proven only to a local mock webhook. | High | An `ALERT_WEBHOOK_URL` or `ALERT_TELEGRAM_CHAT_ID`, then `POST /api/admin/alerts/test` |
| B4 | Groq free tier: 100 requests a day and 8,000 tokens a minute for `openai/gpt-oss-120b`, shared by every student and every feature. It refills one request every 864 s. When it runs out, MATRIX now pauses AI help until it refills, tells students when it'll be back, and alerts you (FX-23). Templates and rules carry on. At 15:00 UTC on 23 December the key had 0 left after this machine had been asleep 7 hours, **so something else is spending it.** | High | Find the other consumer (rotate the key if it isn't production); a paid Groq tier, or a beta with AI help off; optionally `ANTHROPIC_API_KEY` |
| B5 | The live AI evaluation is **BLOCKED** by B4: every real-model call returned 429. AI factuality is proven only against a deliberately lying mock model. | High | B4, then `node scripts/ai-eval.mjs --live` |
| B6 | Zero real applications submitted and confirmed, on any ATS. No vendor can be called production-supported. | High | Your approval for the supervised plan in `FINAL-ATS-COMPATIBILITY.md` §5, with real students' consent |
| B7 | Email sending is off in production (no SMTP settings). "Send it for me" is not offered; students send from their own mailbox. | Medium | SMTP credentials for a domain with SPF and DKIM |
| B8 | Hosted in AWS Sydney (ap-southeast-2), outside India. The privacy page says so. `deploy/EC2.md` recommends Mumbai. | Medium | A decision: accept and disclose (current), or migrate before more data accumulates |
| B9 | The privacy notice has not been reviewed by a lawyer and names no grievance officer. India's DPDP Act obligations have not been assessed by counsel (see `docs/DPDP-REVIEW.md` for the internal review). | Medium | Legal review before a paid pilot |
| B10 | `SIGNUP_ALLOWED_EMAILS` is empty by default: until it is set on the server, anyone with the address can sign up, on the website or through the Telegram bot. | Medium | The invited students' emails |

## ATS and forms

| # | Limitation | Severity |
|---|---|---|
| A1 | Workday, iCIMS, Taleo, SuccessFactors and Google Forms need the candidate's own account or sign-in: always handed to the student (extension). | Medium (by design) |
| A2 | SmartRecruiters (DataDome) and Workday/SuccessFactors (Cloudflare) block MATRIX's cloud browser on the pages probed. MATRIX does not bypass bot checks; the student finishes with the extension in their own browser (not live-tested this pass). DataDome's "enable JS" variant was misreported as "no form" until FX-30. | Medium |
| A3 | Jobvite asks for a country and data consent before its form. MATRIX stops there (consent is the student's); the form behind it was never reached or filled. | Medium |
| A4 | BambooHR: no public posting was found to test. Unknown. | Medium |
| A5 | Employer-specific questions (visa, clearance, "why us", location lists, yes/no questions about the student's situation) are always the student's. Forms with many of them stay "not ready" until answered. On 23 December, 0 of 6 live Greenhouse and Lever forms were ready without the student's answers; 3 of 3 Ashby forms were. | Low (by design) |
| A11 | Keka: on 23 December both live postings showed the job page without its styles and scripts in the cloud browser, and Apply opened nothing ("no form"); on 22 December 4 of 4 worked. Not diagnosed (the egress proxy allows every host the page uses). Re-check before a student relies on Keka; the extension in the student's own browser is the fallback. | High for Keka students |
| A12 | Some employer pages are slow: one Teamtailor posting didn't load within the probe's 30 s. | Low |
| A10 | Lever's location box is an autocomplete. In a dry run with the network cut it shows "No location found", so whether the student's city is accepted there is unproven. | Medium |
| A6 | Upload acceptance is proven on some forms only ("in the form's file box"); on others MATRIX can only say it gave the file. | Medium |
| A7 | Multi-step wizards are fixture-tested (SmartRecruiters-style); no live multi-step form was completed to the final Submit. | Medium |
| A8 | Image captchas and "I'm not a robot" need the student, in a live view (by design). | Low |
| A9 | ATS detection for Jobvite, Recruitee and Taleo uses the generic `custom` adapter; behaviour is correct on the pages probed, but there are no vendor-specific rules. | Low |

## Application execution

| # | Limitation | Severity |
|---|---|---|
| E1 | One cloud-browser task at a time per worker. With 10 students each allowed 10 browser fills a day, a busy hour queues. Browser throughput was not load-tested. | Medium |
| E2 | "Confirmed" means the employer's page said so. MATRIX can't read the employer's inbox; otherwise the student confirms ("Did your application arrive?"). | Low (by design) |
| E3 | An unknown outcome is never retried automatically (by design); the student must answer before anything else happens to that application. | Low (by design) |
| E4 | Accounts are not email-verified. The sign-up allowlist limits who may register, but someone who knows an invited address could register it first. Linking Google later removes the password (documented in `routes/google.rs`). | Medium |

## AI

| # | Limitation | Severity |
|---|---|---|
| I1 | Label matching through AI refuses rather than guesses: on the 26 labelled test labels, MATRIX's rules got 11 right and the lying mock got 0 wrong past the guard; the 15 others were left for the student. Real-model accuracy is unmeasured (B5). | Medium |
| I2 | Cover letters fall back to a template when the AI text fails the fact check; the template is plain. | Low |
| I3 | Prompt-injection defences (tag defusing, canary checks, fact checks) were tested against planted instructions in job text and labels, not against an adaptive attacker. | Medium |
| I4 | The price table in `server/src/observe.rs` (Groq $0.33 in / $0.71 out per 1M tokens) was not re-verified against Groq's current price list. | Low |

## Security and privacy

| # | Limitation | Severity |
|---|---|---|
| S1 | The security review is internal (code review plus automated tests). No independent penetration test has been done. | Medium |
| S2 | No multi-factor authentication for password accounts (Google accounts have Google's). | Low for a 10-student beta |
| S3 | Sessions last 30 days (`SESSION_DAYS`); a student can end them all from Settings. | Low |
| S4 | Rate limits are per IP and per account; there is no global request limit. | Low |
| S5 | Styles allow `'unsafe-inline'` in the CSP (React and chart style attributes); scripts don't. | Low |

## Operations and performance

| # | Limitation | Severity |
|---|---|---|
| O1 | One EC2 instance: no failover. Recovery is restore-from-backup (tested locally) on a new instance. | Medium |
| O2 | Under heavy synthetic load (150 students with 250 ms think time) the API's single CPU saturates: p95 869 ms, data export p50 2.7 s. 50 students at a human pace: p95 12 ms. | Low for the beta |
| O3 | Log retention is Docker's default; no central log store. | Low |
| O4 | The feedback inbox, the account list and pausing are API-only (`/api/admin/feedback`, `/api/admin/users`); there is no admin web page. | Low |
| O5 | The health check, alerts and backups all run on the server, so they can't report the server itself being down. An outside uptime monitor is the operator's to add. | High until added |
| O6 | Pausing an account lets a browser task that is already running finish (it ends within its lease); only new work is refused. | Low |

## Not done

- Real-world validation of 20–30 applications: **pending your approval** (B6). Nothing was submitted to a real employer in this work.
- Production deployment: **not done** (B1), and production is unreachable (B0).
- Live AI evaluation: **BLOCKED** (B5).
