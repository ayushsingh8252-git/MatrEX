# Final security and privacy audit: MATRIX `final-release`, 23 December 2026

**This is an internal review**: reading the code, and automated tests that attack the running stack. It is **not an independent penetration test**, and MATRIX holds no security or privacy certification. It builds on the December audit (`docs/audit/2026-12-matrix-audit/SECURITY-AUDIT.md`, findings MX-xx) and the 19 December production check.

**Result:** no known critical or high-severity vulnerability remains open in the code.

- The first pass fixed four medium issues: CSRF, script CSP, no session revocation, and open sign-up for a closed beta. It also fixed one reliability defect that behaved like denial of service (Argon2 memory, FX-18).
- The beta-hardening pass (§1b) found one more high issue that the first pass had missed: Telegram sign-up bypassed the closed-beta list (FX-26). It also added account pausing (FX-24) and backup integrity checks (FX-27).
- **Production doesn't have any of these fixes.** It isn't deployed, and since 23 December it doesn't answer at all.
- One question is open (§4): **something other than this machine is spending the Groq key.**

## 1. Findings in this pass

| ID | Area | Finding | Severity | Fix | Test |
|---|---|---|---|---|---|
| FX-03 | CSRF | Cookie-authenticated writes accepted from any origin. `SameSite=Lax` stops most cross-site posts, but not same-site subdomains or top-level navigations | Medium | `server/src/csrf.rs`: a write carrying the session cookie must have `Origin` equal to `CORS_ORIGIN` or `APP_URL`; with no `Origin`, `Sec-Fetch-Site: same-site/cross-site` is refused (403, "didn't come from MATRIX") | 4 unit tests; api-smoke: foreign Origin 403, same-site 403, own origin 200, reads unaffected |
| FX-04 | XSS impact | Web server sent only `frame-ancestors`: an injected script could load and run anything | Medium | `deploy/Caddyfile`: `default-src 'self'; script-src 'self'`; styles, fonts, images and connections limited to what the built app uses | csp-e2e: headers checked; 17 pages visited in Chromium, 0 CSP violations, 0 page errors, outside requests aborted |
| FX-05 | Sessions | No way to end other sessions after a shared computer or a lost phone | Medium | `POST /api/auth/logout-all` (all sessions and extension tokens, one transaction); Settings → Sign out of all devices | api-smoke: two sessions both end; signing in again works |
| FX-22 | Abuse | Sign-up open to anyone with the address; strangers would share the beta's AI quota and limits | Medium | `SIGNUP_ALLOWED_EMAILS` (emails and `@domain`), applied to password and Google sign-up; 403 "closed beta"; existing accounts unaffected | unit tests (look-alike domains refused); ops-e2e: outsider and look-alike refused, no row created, listed domain allowed |
| FX-15 | IDOR (consistency) | `DELETE /me/applications/{id}/cover-letter` for another student's application answered `{removed:true}`. Nothing was removed (the delete was scoped), but the answer differed from every other owned resource | Low | Ownership checked first: 404 | isolation-e2e |
| FX-18 | Availability | Each Argon2 hash (19 MiB) stayed in the allocator: ~40 sign-ups or sign-ins in a burst took the API past its 768 MiB cap and it was OOM-killed (exit 137) | High (reliability) | At most 4 hashes at once; `MALLOC_MMAP_THRESHOLD_` and `MALLOC_ARENA_MAX=2` in the API image | burst test: 80 sign-ups + 130 sign-ins → ~20 MiB; load tests 0 errors |
| — | Secrets in logs | Checked: Telegram, AI and webhook errors strip URLs (`without_url`), so tokens in URLs never reach logs; `Secret` prints as `Secret(…)` | — | none needed | code review |

## 1b. Findings in the beta-hardening pass (23 December)

| ID | Area | Finding | Severity | Fix | Test |
|---|---|---|---|---|---|
| FX-26 | Access control | The Telegram bot made an account for anyone who shared a phone number. `SIGNUP_ALLOWED_EMAILS` applied only to the website, so the closed beta could be bypassed: strangers could use the shared AI quota, the cloud browser and the daily limits | High | `Config::closed_beta()`. While it is on, Telegram only connects accounts made on the website (Settings → Connect Telegram); a stranger's number is refused and nothing is stored. Accounts already made on Telegram still sign in | ops-e2e §2b: the welcome says closed beta; a stranger's contact is refused and no user row is made; an existing Telegram user is welcomed back |
| FX-24 | Account control | An abusive or compromised account could only be deleted, which destroys the student's data | Medium | `suspended_at`/`suspended_reason` (migration 0038). `current_user`, extension tokens, Google and Telegram sign-in refuse a paused account. Pausing deletes sessions, extension tokens, Telegram links and link codes in one transaction and is audit-logged. A wrong password never reveals the pause | ops-e2e §2c (17 checks) |
| FX-23 | Availability | A used-up AI quota made every call wait and retry, and nobody was told | Low (security), P2 (product) | Quota pause and `ai_quota` alert | unit tests |
| FX-27 | Backup integrity | A truncated S3 upload counted as success; the S3 copy was never restore-tested | Medium | Size compare; `verify-backup.sh` restores the S3 copy into a throwaway Postgres with no network | backup-e2e |
| FX-29 | Backup integrity | A damaged dump that reads as empty passed verification's restore step, and the failure that followed wasn't recorded | Medium | The archive must list MATRIX's tables; every early stop recorded | backup-e2e |

Controls re-read in this pass and found sound:
- the CSRF guard (`csrf.rs`);
- session hashing and revocation;
- the admin token's constant-time compare and IP limit;
- the worker's claim with leases and stale recovery;
- the crawler's `PublicOnly` resolver, `public_ip()` (NAT64, 6to4, Teredo and mapped addresses refused) and redirects re-checked;
- the production compose file (memory caps, `pids_limit`, private-address allowances forced off);
- the Caddy CSP.

`npm audit` found 0 vulnerabilities in the web app and in the worker. `cargo audit` runs in CI and wasn't re-run here.

## 2. Controls verified

| Area | Control | Evidence |
|---|---|---|
| Passwords | Argon2id (`Argon2::default()`), 8–256 characters, verified in a blocking pool, at most 4 at once | `server/src/auth.rs`; Rust tests |
| Sessions | Random token, stored as SHA-256 only; cookie `HttpOnly`, `SameSite=Lax`, `Secure` in production (`COOKIE_SECURE`), 30 days; logout and logout-all | `auth.rs`; api-smoke |
| Google sign-in | OAuth code flow with PKCE; only Google-verified emails; linking removes the password and ends sessions; closed-beta list applies to new accounts | `routes/google.rs` |
| Brute force | Per IP (last `X-Forwarded-For` hop, set by Caddy): login 30/15 min, sign-up 20/h, wrong admin token 10/15 min | `auth.rs` `ip_limits`; api-smoke, limits-e2e |
| Per-student limits | 20 agent runs, 10 browser fills, 10 emails, 30 AI label matches, 20 feedback messages a day; AI features 15–30 a day | `routes/agent.rs`, `extension.rs`, `feedback.rs`; limits-e2e |
| Student isolation | Every owned resource is filtered by the signed-in user; another student's id gives 404 with nothing of the owner's in the answer | **isolation-e2e: 65/65** (33+ routes with A's ids as B, the extension with B's token, feedback linking A's run, B's lists and export, A's data unchanged) |
| Admin and worker | `x-admin-token` (16+ chars) compared in constant time and rate-limited; worker token (32+) compared by digest; both 404 when unset | `routes/admin.rs`, `routes/worker.rs` |
| Extension | Bearer `mxe_…` tokens, acts only on runs the student approved | extension-e2e |
| Approval | The server refuses to fill, submit or send before the student's approval; Submit once; an unknown outcome is never pressed again | browser-e2e ("filling refused before approval", "nothing submitted before approval", "no new run once submitted"), reliability-e2e ("an unknown outcome is never pressed again") |
| SSRF (cloud browser) | Every connection goes through `worker/egress.mjs`, which resolves the name, refuses private, loopback, link-local, metadata, NAT64 and mapped addresses, and connects to the address it checked (no DNS rebinding); non-web ports refused; WebSockets checked | **egress-e2e 118/0**; browser-e2e "private address refused" |
| SSRF (job links) | Apply Anywhere refuses internal addresses before fetching | apply-anywhere-e2e |
| Uploads | Resume PDF/DOC/DOCX ≤ 5 MB, type checked by content; served only to the owner and the owner's extension | api-smoke, extension-e2e |
| Headers | HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, CSP with `script-src 'self'`, `frame-ancestors` | csp-e2e |
| CORS | Only `CORS_ORIGIN` with credentials | production check 19 Dec |
| Secrets | `.env` git-ignored; test suites use test-only keys and mock providers (`scripts/test-all.sh`); `Secret` type redacts; no key in evidence files (checked: no `gsk_`, organisation id redacted) | `config.rs`; grep of `docs/release/evidence` |
| Logs and alerts | Alerts carry no student data (checked: email, name, phone, feedback text absent from every alert); feedback alerts carry only the kind and id; Langfuse gets metadata only unless `LANGFUSE_CAPTURE_CONTENT` (masked) | ops-e2e |
| Data rights | Download everything (`/me/export`, includes feedback), delete the account (password or typed confirmation), AI off by default | api-smoke, feature-smoke |
| Dependencies | `cargo audit` in CI (`.github/workflows/ci.yml`) | CI |

## 3. Privacy

- The privacy notice (`/privacy`, `src/pages/Privacy.tsx`) was written from the code: what is kept and for how long (screenshots 30 days, profile history 2 years, chats 90 days if kept), which AI providers see what and only with consent, hosting in AWS Sydney (outside India), backups (7 days on the server, up to 30 off-site), and how to download, delete and sign out everywhere. **It has not been reviewed by a lawyer** and names no grievance officer. `docs/DPDP-REVIEW.md` is an internal review, not legal advice.
- Data leaves India: hosting (Sydney), Groq and Gemini (US), Langfuse (EU by default). The notice and the AI help switch say so.
- Students must be 18+ (stated, not verified).

## 4. Open items

| Item | Severity | Note |
|---|---|---|
| Production not deployed with these fixes, and not answering since 23 December | High until deployed | `FINAL-DEPLOYMENT-RUNBOOK.md`. Production still lacks CSRF, CSP and the closed beta, and allows Telegram sign-up without the list |
| Groq key spent by an unknown consumer | High until explained | At 15:00 UTC on 23 December it had 0 of 100 requests left, after this machine had been asleep for 7 hours and its developer stack had made no AI call. If production isn't the consumer, treat the key as leaked: rotate it in the Groq console and in each `.env` that holds it |
| No independent penetration test | Medium | Recommended before a paid pilot (§6) |
| No email verification at sign-up | Medium | The closed-beta list limits who may register but doesn't prove they own the address. Mitigation: if a student later signs in with Google, the account becomes Google-only and its password and sessions are removed |
| No MFA for password accounts | Low | Google accounts use Google's |
| `style-src 'unsafe-inline'` | Low | Needed by React and chart style attributes; scripts are not inline |
| No global rate limit | Low | Per IP and per account only |
| Secrets in the developer `.env` | Low | It holds spare keys (`GROQ_API_KEY1..4`, `GOOGLE_API_KEY1..3`) that MATRIX doesn't read. They were not used. Keep `.env` out of every image and backup |

## 5. Threat model (beta, 5–10 students, one server)

**Assets:**
- students' profiles, resumes, phone numbers and application history;
- session, extension and Telegram links;
- API keys (Groq, Gemini, Telegram bot, SMTP, the admin and worker tokens);
- the database and its backups (local and S3);
- the employers' trust: no unapproved or wrong submissions.

**Actors:**
- an outsider on the internet;
- an uninvited person who knows the address;
- an invited student acting against another student;
- a hostile job ad or employer page;
- a hostile email or Telegram message;
- someone holding a leaked key or backup.

| Entry point | Threat | Mitigation | Residual risk |
|---|---|---|---|
| Sign-up (web, Google, Telegram) | Strangers join the closed beta, or claim an invited address first | Allowlist on every path (FX-22, FX-26); IP limits; Google sign-in reclaims a squatted address | No email verification |
| Sign-in | Password guessing, stolen session | Argon2id; per-IP limits; hashed 30-day sessions; sign out everywhere; account pausing | No MFA; no per-account lockout |
| Browser requests | CSRF, XSS | Origin/Sec-Fetch-Site guard on cookie writes; CSP `script-src 'self'`; React escaping | `style-src 'unsafe-inline'` |
| API objects | One student reading another's data (IDOR) | Every owned query filtered by user; 404 for others' ids | Tested on 33+ routes, not proven for all |
| Admin and worker APIs | Token guessing | 16+/32+ character tokens, constant-time or digest compare, IP limit, 404 when unset | A single shared admin token; no per-operator audit identity |
| Cloud browser | SSRF to the metadata service or internal hosts; a hostile employer page | Egress proxy resolving and pinning public addresses only; no private ranges; worker memory and pids caps | A browser sandbox escape (Chromium 0-day) would reach the worker container |
| Job ads, form labels, resumes into the AI | Prompt injection: invented facts, data sent elsewhere | Data tags the text can't close; facts only from the profile; fact check of AI text; the student approves everything | Tested against fixed injections, not an adaptive attacker |
| Extension | Token theft from the student's browser | Bearer token acts only on approved runs; ended by pausing or sign out everywhere | A compromised student browser can do what the student can |
| Telegram bot | Impersonation, link hijack | Phone shared by Telegram itself; one-time link codes; pausing unlinks | Telegram account takeover is outside MATRIX |
| Backups | Leak or loss | Files 600 in a 700 folder; S3 bucket via the instance role; restore-checked weekly | Not encrypted by MATRIX (relies on S3 server-side encryption); real bucket policy unverified |
| Keys | A leaked key spent or abused | Keys only in `.env`; logs strip URLs; `Secret` redacts | The Groq key is being spent by something unknown (§4) |
| Alerts and logs | Student data leaking to a chat or webhook | Alerts carry ids and counts only (tested) | Docker logs kept locally with default rotation |

## 6. Needs an outside expert

- **Penetration test.** Authentication and sessions, the extension token flow, the Telegram link flow, the egress proxy and cloud-browser isolation, and the admin API. These are the areas an internal review can't prove.
- **Legal review.** The privacy notice and DPDP Act duties: notice, consent, a grievance officer, and transfer to AWS Sydney and US AI providers. Also whether filling and submitting forms on employers' career sites for a student is allowed by each ATS vendor's terms, and the wording of the students' consent for supervised real applications.
