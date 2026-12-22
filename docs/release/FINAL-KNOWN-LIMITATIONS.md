# Known limitations: MATRIX `final-release`, 23 December 2026

Everything here is known and is either handled visibly (the student is told, and nothing is sent) or waiting on an action outside the repository. None of it fails silently. Severity: **High** limits the beta's value or safety and needs a decision; **Medium** is a visible gap; **Low** is cosmetic or rare.

## Blocked on you (credentials, approval or a business decision)

| # | Limitation | Severity | What unblocks it |
|---|---|---|---|
| B1 | Production still runs the 19 December build (`3b40888`, migrations 1–30). None of this release is deployed: no CSRF guard, no CSP, no alerts, no closed-beta sign-up, no feedback, the Argon2 memory fix missing. | High | Your authorization to deploy `final-release` (runbook: `FINAL-DEPLOYMENT-RUNBOOK.md`) |
| B2 | No backup runs on the server (no cron on 19 December). The scripts are tested locally; S3 copy (`BACKUP_BUCKET`) and its IAM role are not verified. | High | Install with `deploy/install-ops-cron.sh` after the deploy; one `backup.sh` + `verify-backup.sh` run on the server |
| B3 | Alerts have no real channel. Delivery is proven only to a local mock webhook. | High | An `ALERT_WEBHOOK_URL` or `ALERT_TELEGRAM_CHAT_ID`, then `POST /api/admin/alerts/test` |
| B4 | Groq free tier: 100 requests a day and 8,000 tokens a minute for `openai/gpt-oss-120b`, shared by every student and every feature. It ran out during this pass (HTTP 429). When it runs out, MATRIX falls back to templates and rules (tested), but AI help stops for everyone until the window frees. | High | A paid Groq tier (Developer) or a decision to run the beta on templates; optionally `ANTHROPIC_API_KEY` |
| B5 | The live AI evaluation is **BLOCKED** by B4: every real-model call returned 429. AI factuality is proven only against a deliberately lying mock model. | High | B4, then `node scripts/ai-eval.mjs --live` |
| B6 | Zero real applications submitted and confirmed, on any ATS. No vendor can be called production-supported. | High | Your approval for the supervised plan in `FINAL-ATS-COMPATIBILITY.md` §5, with real students' consent |
| B7 | Email sending is off in production (no SMTP settings). "Send it for me" is not offered; students send from their own mailbox. | Medium | SMTP credentials for a domain with SPF and DKIM |
| B8 | Hosted in AWS Sydney (ap-southeast-2), outside India. The privacy page says so. `deploy/EC2.md` recommends Mumbai. | Medium | A decision: accept and disclose (current), or migrate before more data accumulates |
| B9 | The privacy notice has not been reviewed by a lawyer and names no grievance officer. India's DPDP Act obligations have not been assessed by counsel (see `docs/DPDP-REVIEW.md` for the internal review). | Medium | Legal review before a paid pilot |
| B10 | `SIGNUP_ALLOWED_EMAILS` is empty by default: until it is set on the server, anyone with the address can sign up. | Medium | The invited students' emails |

## ATS and forms

| # | Limitation | Severity |
|---|---|---|
| A1 | Workday, iCIMS, Taleo, SuccessFactors and Google Forms need the candidate's own account or sign-in: always handed to the student (extension). | Medium (by design) |
| A2 | SmartRecruiters (DataDome) and Workday/SuccessFactors (Cloudflare) block MATRIX's cloud browser on the pages probed. MATRIX does not bypass bot checks; the student finishes with the extension in their own browser (not live-tested this pass). | Medium |
| A3 | Jobvite asks for a country and data consent before its form. MATRIX stops there (consent is the student's); the form behind it was never reached or filled. | Medium |
| A4 | BambooHR: no public posting was found to test. Unknown. | Medium |
| A5 | Employer-specific questions (visa, clearance, "why us", location lists) are always the student's. Forms with many of them stay "not ready" until answered. | Low (by design) |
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
| O4 | The feedback inbox is API-only (`/api/admin/feedback`); there is no admin web page. | Low |

## Not done

- Real-world validation of 20–30 applications: **pending your approval** (B6). Nothing was submitted to a real employer in this work.
- Production deployment: **not done** (B1).
- Live AI evaluation: **BLOCKED** (B5).
