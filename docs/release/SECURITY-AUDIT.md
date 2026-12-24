# Security audit: MATRIX `final-release`, 23–24 December 2026 (recovery and beta pass)

**What this is.** An internal review of `final-release`: reading the code, scanning it, and running automated tests that attack the running stack. It is **not an independent penetration test**, and MATRIX holds no security certification. It extends `FINAL-SECURITY-AUDIT.md` (earlier the same day, findings FX-xx) and the December audit (`docs/audit/2026-12-matrix-audit/`, findings MX-xx). Controls checked there are not repeated here.

**Scope.**
- The nine commits pushed in PR #3.
- This pass's own changes: invitations, emergency stops, AI limits, sign-in anomaly alerts, the operator's application history and backup permissions. They are in the commits listed in `PRODUCTION-DEPLOYMENT-REPORT.md` §1.
- Production itself couldn't be examined: it doesn't answer (`PRODUCTION-RECOVERY-REPORT.md`).

**Result.**
- **Critical:** none open in the code.
- **High:** two open, both outside the code:
  - the Groq key is being spent by something unknown;
  - production runs older code without the fixes, if it runs at all.
- **This pass:** six findings fixed and tested.

## 1. Method

| Check | Tool | Result |
|---|---|---|
| Secrets in all Git history, the working tree and the nine commits | gitleaks 8.30.1 (`--redact`) | No real secret committed (`RELEASE-PREPARATION-REPORT.md` §2) |
| Personal data in the commits | grep for emails, phone numbers, key prefixes | Test personas and synthetic numbers only |
| Dependencies | `npm audit` (web, worker), `cargo audit` 0.23.0 | 0 vulnerabilities; 5 maintenance warnings (§4) |
| New code | Reading it against the threat model (§5) | Findings in §2 |
| Behaviour | `scripts/test-all.sh` (18 suites) and the operations suite's new sections | §6 |

## 2. Findings

Severity is the impact if exploited in a 5–10 student closed beta, given the controls already in place.

| ID | Severity | Area | Finding | Status |
|---|---|---|---|---|
| SA-01 | **High** | Keys | The configured Groq key is being spent outside this machine. At 18:10 UTC on 23 December, one request found 0 of 100 left, and the bucket had refilled less than 864 s earlier. Overnight, with this machine off, about 48 more requests were spent (§3). No running container here holds that key. | **Open.** Owner action (§3) |
| SA-02 | **High** | Deployment | Production last ran commit `3b40888` (19 December). That code lacks CSRF, CSP, the closed beta on every sign-up path, account pausing and everything below. If the instance comes back as it was, those gaps come back with it. | **Open** until deployed (`PRODUCTION-DEPLOYMENT-REPORT.md`) |
| SA-03 | Medium | Sign-up | With no email verification, a listed email (`SIGNUP_ALLOWED_EMAILS`) let whoever typed it first take the account. A stranger who knew or guessed an invited address could register before the student and see what MATRIX shows them. | **Fixed:** invitations (§2.1) |
| SA-04 | Medium | Incident response | There was no way to stop automated applying, or all AI calls, quickly. The only options were stopping containers over SSH, which wasn't working, or pausing students one by one. | **Fixed:** emergency stops (§2.2) |
| SA-05 | Medium | AI spend | Per-student AI limits existed (15–60 a day per feature), but there was no total. Ten students at their limits, or one bug in a loop, could spend the provider's whole daily quota, and a failing provider was retried on every call. | **Fixed:** daily allowance and circuit breaker (§2.3) |
| SA-06 | Medium | Detection | Password guessing and admin-token guessing were rate-limited per IP but never reported, so a spread-out attack was invisible. | **Fixed:** `auth_anomaly` alert (§2.4) |
| SA-07 | Low | Backups | `deploy/EC2.md`'s IAM policy granted only `s3:PutObject`. The FX-27 read-back needs `s3:ListBucket` and `s3:GetObject`, so on production it would have failed every night. The policy also didn't say to withhold `DeleteObject`. | **Fixed (FX-31).** `backup.sh` names the missing permission; the policy is least privilege with versioning advised. Applying it on AWS is an owner action |
| SA-08 | Low | Accountability | The operator couldn't see, in one place, which applications were sent, for whom and on whose approval. | **Fixed:** `GET /api/admin/submissions` (§2.5) |
| SA-09 | Medium | Assurance | No independent penetration test. | Open (before a paid pilot) |
| SA-10 | Medium | Sign-up | Password sign-up by a listed email without a link remains possible when `SIGNUP_ALLOWED_EMAILS` is set: SA-03 is fixed only when the beta runs on invitations. | Open by design. `STUDENT-BETA-OPERATIONS.md` says to leave the list empty and set `SIGNUP_INVITE_ONLY=true` |
| SA-11 | Low | Admin | One shared admin token; the audit log can't tell operators apart. | Open (acceptable for one operator) |
| SA-12 | Low | Sessions | No MFA for password accounts. | Open (Google accounts use Google's) |
| SA-13 | Low | Headers | `style-src 'unsafe-inline'`, needed by React style attributes. | Open (scripts aren't inline) |
| SA-14 | Low | Keys | The developer `.env` holds spare keys MATRIX doesn't read (`GROQ_API_KEY1..4`, `GOOGLE_API_KEY1..3`). Untracked harness scripts from 22 December (`harness/keys.py`, `keys2.py`) call Groq with them. | Open. Delete the scripts; keep `.env` out of images and backups |
| SA-15 | Info | Repository | The repository is **public**. No secret is in it (§1). The release documents describe open items without exploit steps. | Accepted |
| SA-16 | Info | Dependencies | `cargo audit` warnings: `chrono` and `ttf-parser` unmaintained; `serde` 1.0.229 yanked. | Update with the next dependency bump |
| SA-17 | Info | Hosting | A Vercel project (`matr-ex-ayush`, `vercel.json`, since 5 December) builds the frontend on every push. Its public site, `matr-ex-ayush.vercel.app`, is the frontend alone: no API (`/api/*` gives 404), and the login page says the server isn't connected. Branch previews sit behind Vercel's sign-in (302 to `vercel.com/sso-api`). The public bundle was scanned on 24 December: no key patterns, no API address. | Accepted. Know that merging changes that public site (`PRODUCTION-DEPLOYMENT-REPORT.md` §6) |

### 2.1 Invitations (SA-03)

- `POST /api/admin/invites {email, days?, note?}` makes a link for one email: 32 random bytes as hex.
  - It expires after 7 days by default, at most 30.
  - It works once.
- **Only the token's SHA-256 is stored.** A database leak or backup doesn't give working links. The token appears once, in the operator's answer.
- **Password sign-up with a link:**
  - the token must be open (not used, revoked or expired);
  - the email typed must be the invited one;
  - the invite is marked used in the same transaction that creates the account, and a link used twice at once creates one account.
- **Google sign-in:** Google proves the address, so an open invite for that email is enough. It is then marked used.
- **Telegram:** while the beta is closed, Telegram only connects accounts made on the website (FX-26), so invitations can't be bypassed there.
- **Errors leak nothing.** Unknown, used, revoked and expired links give the same answer, so a guess can't tell them apart. `GET /api/auth/invite` is limited per IP like sign-up (20 an hour).
- **Revoking** stops an open link. A used one can't be revoked (409, "pause the account instead"). A new invite for the same email revokes the previous one.
- **Audit:** `invite_created`, `invite_revoked` and `invite_used` record the invite's id, never the email.
- Files: `server/migrations/0039_beta_controls.sql`, `server/src/routes/beta.rs`, `routes/auth.rs`, `routes/google.rs`, `src/pages/Login.tsx`.

### 2.2 Emergency stops (SA-04)

- `POST /api/admin/switches/{automation|ai}/stop {reason?}` and `/resume`. The state is kept in the database (`ops_switches`), so a restart doesn't undo a stop.
- **`automation` stopped:**
  - starting, retrying, filling or sending a run is refused (503, "The MATRIX team has paused applying for now…");
  - follow-up emails and the extension's fill and map are refused;
  - the worker gets no new work;
  - a run already in the browser is refused at Submit and handed to the student with the same message.
  - **Nothing is pressed after the stop.**
- **`ai` stopped:** every AI call (chat, drafts, form labels, vision) is refused before a request is made, and the assistant tells students AI help is off.
- **Alerts:** every alert round while stopped reports "Applying is STOPPED" or "AI is STOPPED", then RESOLVED on resume. That way a stop can't be forgotten.
- **Audit:** `switch_stopped` and `switch_resumed`, with the reason.
- **Health:** `/api/health` shows `"applying": "stopped"` and `"ai": "stopped"`.
- Files: `server/src/switches.rs`, `routes/beta.rs`, `routes/agent.rs`, `routes/worker.rs`, `routes/followups.rs`, `routes/extension.rs`, `llm.rs`.

### 2.3 AI limits (SA-05)

- **Daily allowance:**
  - `AI_DAILY_REQUESTS` and `AI_DAILY_TOKENS` cap all students together, per UTC day.
  - It counts text-model calls (Groq, and Claude if the fallback is on). Vision (Gemini, used only when the cloud browser reads a screenshot) is covered by the AI stop and the per-student browser limit, not by the allowance.
  - When one is spent, AI calls are refused without a request until midnight UTC. Students are told when it renews, and the operator gets an `ai_budget` alert.
  - The admin switches view shows the day's use.
- **Circuit breaker:**
  - after 5 failures in a row (not counting quota answers), the provider isn't called for 60 s;
  - the health check shows `"ai": "failing"`;
  - one success closes it.
- **Optional fallback:**
  - `AI_FALLBACK=anthropic` sends a call to Claude when Groq's quota is used up or its breaker is open. It only applies when both keys are set.
  - It is off by default. Turning it on sends student text to a second US provider, which the privacy notice must name first.
- Files: `server/src/llm.rs`, `config.rs`, `main.rs`, `alerts.rs`.

### 2.4 Sign-in anomalies (SA-06)

- Each alert round counts failed password sign-ins and wrong admin tokens over 15 minutes, across all IPs.
- **Thresholds:** 20 or more failed passwords, or 5 or more wrong admin tokens, raise `auth_anomaly`.
- **What it carries:** counts only, no emails or IPs.
- **What isn't counted:**
  - a missing admin token, so ordinary requests without one don't trip it;
  - a paused account's sign-in, because it isn't a wrong password.
- Files: `server/src/alerts.rs`, `routes/auth.rs`, `routes/admin.rs`.

### 2.5 Operator's application history (SA-08)

`GET /api/admin/submissions?days=7` (1–90) lists every application MATRIX sent or was told about:
- the student's sign-in email;
- the employer, ATS and method;
- the status and outcome;
- the approval it rests on (`{step, at}`);
- the kind and reference of any evidence, and the failure reason.

It leaves out resumes, answers and the page's text. `GET /api/admin/users` adds `aiUsesLast24h` and `runsHandedBackLast7Days` per student.

## 3. SA-01: the Groq key

| Fact | Evidence |
|---|---|
| The key in `.env` (`GROQ_API_KEY`) answered 429 with 0 of 100 requests left at 18:10 UTC. The probe used the smallest request possible | Response headers: `x-ratelimit-remaining-requests: 0`, `reset-requests: 24h0m0s`, `retry-after: 864` |
| Groq's free tier refills one request every 864 s. A reset of 24h0m0s means the bucket was at 0 within one refill interval: **something spent a request in the 14 minutes before** | Groq's limits for `openai/gpt-oss-120b`: 100 requests a day |
| **24 December, 05:57 UTC**, after this machine had been off for about 11 hours (about 49 refills): one tiny request answered 200 and left 0 of 100, `reset-requests: 24h0m0s`. **About 48 requests were spent overnight by something else, steadily** | Response headers |
| On this machine, two stopped containers hold the same key (compared by SHA-256, not printed): `matrix-api-1`, the developer stack, which exited at 15:57 UTC on 23 December, and `mft-api`, an old test container, stopped since 19 December. No running container has it | `docker inspect`, hashed |
| All of MATRIX's AI calls are triggered by student actions. There is no timer that calls the AI | `server/src/` |
| `deploy/EC2.md` tells the operator to use "the same keys as on your laptop", so production probably has this key | `deploy/EC2.md` |
| Production can't be checked: it doesn't answer, and this machine's AWS credentials are invalid | `PRODUCTION-RECOVERY-REPORT.md` |

**Possible consumers, most likely first:**
1. Production, if it runs but can't be reached from outside (for example a security-group change), with students or the Telegram bot using it.
2. Another copy of the `.env`: another machine, a backup, or a hosted demo.
3. A leak: someone else using the key.

The key appears in no Git history and no image layer pushed anywhere I can see. I can't rule out 2 or 3 from here.

**Recommended (needs your authorization; I haven't revoked or rotated anything):**
1. In the Groq console (API keys), look at this key's last use and usage graph. Compare it with production's state from the AWS console.
2. **Create a replacement key for each environment**: one for production, one for development. Put production's in the server's `.env` only during the authorized deploy.
3. Then revoke the old key. Revoking first would break production's AI help, if production is running, before it has a replacement. That is why the plan comes first (safety rule 12).
4. Set `AI_DAILY_REQUESTS` on production, below the tier's limit, so a runaway loop in MATRIX can't use up the provider's quota for everyone.
5. On a paid tier, set a spending limit in the provider's console. That is the only cap on a leaked key used outside MATRIX.

## 4. Dependencies

| Component | Result |
|---|---|
| Web app | `npm audit`: 0 |
| Worker | `npm audit`: 0 |
| API | `cargo audit` 0.23.0: 0 vulnerabilities. Ignored: RUSTSEC-2026-0459 (`libsqlite3-sys`) and RUSTSEC-2023-0071 (`rsa`), in crates sqlx lists but MATRIX never builds; CI's `cargo tree` step fails if either is ever built. Warnings: SA-16 |

## 5. Threat model additions

These rows add to `FINAL-SECURITY-AUDIT.md` §5.

| Entry point | Threat | Mitigation now | Residual risk |
|---|---|---|---|
| Invite link | A forwarded or leaked link | One use, one email, expires (≤ 30 days), revocable, stored as a hash. A new invite for the email kills the old one | A student who forwards their own link before using it gives it away. It still only works for their email |
| Invite lookup | Guessing tokens | 256-bit tokens; per-IP limit; unknown, used and expired links look alike | None meaningful |
| Shared AI quota | One student or a bug spends it for everyone | Per-student, per-feature limits; a global daily allowance; circuit breaker; quota pause | The provider's own quota still applies if the allowance is set above it |
| An incident in progress | Wrong applications going out | `automation` stop: refused at every entry point and at Submit | Applications already submitted can't be recalled; the operator contacts the employer |
| Operator's token | Guessed or leaked | 16+ characters, constant-time compare, IP limit, anomaly alert | One token for everything; rotate by changing `ADMIN_TOKEN` and restarting |

## 6. Tests for this pass's fixes

| Fix | Test |
|---|---|
| Invitations | `scripts/ops-e2e.mjs` §2d: link made, stored as a hash, looked up; sign-up refused without a link, with another email and with a used link; used once; listed; replaced and revoked; a used invite can't be revoked (409); an expired link refused; bad input 400; audit without emails. Rust: `a_token_is_stored_as_its_hash` |
| Emergency stops | `ops-e2e.mjs` §3b: a run refused while stopped (503); the row kept; "Applying is STOPPED" alert; resume, and the run starts; RESOLVED; the AI stop shown to the student; unknown switch 404; audit order. Rust: `a_stop_blocks_only_its_own_part` |
| AI limits | Rust: `the_daily_allowance_counts_requests_and_tokens_and_renews_at_midnight`, `a_spent_allowance_or_the_ai_stop_refuses_without_a_request`, `the_breaker_opens_after_failures_in_a_row_and_a_success_closes_it`, `a_failing_provider_opens_the_breaker_and_the_fallback_answers` |
| Sign-in anomalies | Rust: `many_failed_sign_ins_or_admin_tokens_are_an_anomaly`, `a_spent_allowance_and_emergency_stops_are_reported_while_they_last` |
| Application history | `ops-e2e.mjs` §5: needs the admin token; shows the student's email, employer, status, outcome and approval |
| Backup permissions (FX-31) | `scripts/backup-e2e.mjs` case 6: without `s3:ListBucket` the backup fails and names the permission |

Results are in `PRODUCTION-DEPLOYMENT-REPORT.md` §2.

## 7. Needs an outside expert

Unchanged from `FINAL-SECURITY-AUDIT.md` §6:
- a penetration test of sign-in, the extension and Telegram flows, the egress proxy and the admin API;
- a legal review of the privacy notice, DPDP duties and the students' consent wording.
