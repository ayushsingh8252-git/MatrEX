# Final security and privacy audit: MATRIX `final-release`, 23 December 2026

**This is an internal review**: reading the code, and automated tests that attack the running stack. It is **not an independent penetration test**, and MATRIX holds no security or privacy certification. It builds on the December audit (`docs/audit/2026-12-matrix-audit/SECURITY-AUDIT.md`, findings MX-xx) and the 19 December production check.

**Result:** no known critical or high-severity vulnerability remains open in the code. Four medium issues were fixed in this pass (CSRF, script CSP, no session revocation, open sign-up for a closed beta) and one denial-of-service-shaped reliability defect (Argon2 memory, FX-18). **Production does not have these fixes yet** (not deployed).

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
| No independent penetration test | Medium | Recommended before a paid pilot |
| No email verification at sign-up | Medium | The closed-beta list limits who may register; it doesn't prove ownership of the address |
| No MFA for password accounts | Low | Google accounts use Google's |
| `style-src 'unsafe-inline'` | Low | Needed by React and chart style attributes; scripts are not inline |
| No global rate limit | Low | Per IP and per account only |
| Production not yet deployed with these fixes | High until deployed | `FINAL-DEPLOYMENT-RUNBOOK.md` |
