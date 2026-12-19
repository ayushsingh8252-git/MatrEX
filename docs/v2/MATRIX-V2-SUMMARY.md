# MATRIX V2: everything done so far

Latest as of 17 December 2026. This one file covers the whole of V2 pass 1. The detailed documents beside it in `docs/v2/` say the same things at more length.

## In one paragraph

Phase 0 (audit and plans) and Phase 1 (critical fixes) are done. All **971 automated checks across 11 test suites pass**. No employer site was opened and nothing was sent to anyone, so **confirmed real submissions are still 0**, and no ATS can yet be called production-supported. Phases 2–12 (adapters, vendor work, analytics, new pages) were not started: the brief says not to expand ATS support while critical problems remain. **Nothing has been committed yet.**

## Scoreboard

| Measure | Value |
|---|---|
| Automated checks passing | 971 of 971 (11 suites) |
| New checks written | 114 browser-security, 9 form-filler, 22 Rust unit tests |
| Audit issues fixed | 17 (MX-01, 02, 03, 04, 07, 08, 10, 11, 12, 13, 14, 15, 16, 18, 26, 30, 33) |
| New bugs found and fixed | 2 |
| Live employer forms opened | 0 |
| Real applications submitted | 0 |
| Confirmed submissions | 0 |
| ATS at "production-supported" | 0 |

---

## 1. What was fixed

### Security

| Problem | Fix | Proof |
|---|---|---|
| **The cloud browser could reach internal addresses** (database, cloud metadata) through redirects, WebSockets, disguised IPv6 forms, or DNS rebinding (MX-01, MX-30) | Every browser connection now goes through a local proxy (`worker/egress.mjs`). It refuses private, reserved and disguised addresses and internal names, allows web ports only, and connects only to the exact address it checked, so a changed DNS answer can't redirect it | 114 checks pass. A control run shows the rebinding attack *does* work without the proxy, so the test is meaningful |
| **A hostile form label steered the AI to the salary field** (MX-14) | Labels that read like instructions are never sent to the AI. An AI choice for a sensitive field (salary, phone, email, gender…) is kept only if the label is about that topic | Unit test with the audit's exact label |
| **No limit on guessing passwords across accounts, sign-ups, or admin tokens** (MX-15) | Limits per IP address: 30 sign-ins / 15 min, 20 sign-ups / hour, 10 wrong admin tokens / 15 min | Unit tests, and checked live: the 31st attempt was refused while another address was unaffected |
| **A vulnerable dependency** (MX-16) | serde_json 1.0.154 → 1.0.157 | Cargo.lock |

### AI correctness

| Problem | Fix | Proof |
|---|---|---|
| **Personal-fact questions reached the AI** ("eligibility to work", "when can you start", "certifications"…; 7 of 22 slipped through) (MX-02) | The question gate is now an allow-list: only motivation-type questions ("Why do you want to join us?") can be drafted. Everything else goes to the candidate | All 7 audit misses now refused |
| **AI invented facts and passed the check** (fake visa status, years, employers, degrees, links) (MX-02, MX-03) | New grounded fact check (`factcheck.rs`). The candidate's facts are kept separate from the job text. Every number (digits or words), skill, degree, job title, employer, status claim, link and name must come from the candidate's own facts. Cut-off text is refused | All 17 faulty texts the audit planted are refused. Applies to form answers **and** email openings |
| **Broken or cut-off AI replies counted as success; a hung call blocked for 2 minutes** (MX-07, MX-08) | 30 s to the first response, 20 s of silence ends the stream. A reply with no ending or no text is not used | Existing AI tests pass; seen working in a live run |

### Email

| Problem | Fix | Proof |
|---|---|---|
| **Email was off with your `.env`**: the code read `SMTP_URL`, while `.env` has `SMTP_HOST/PORT/USER/PASSWORD` (MX-04) | Both forms work. The sender defaults to `SMTP_USER` when it's an address. A half-filled mail setup now **stops the API at start-up** instead of quietly turning email off | 7 unit tests. Your `.env` now resolves to a working setup (values not printed) |
| **Bounces were invisible**: "the mail server accepted it" was the only signal (MX-10) | Every email now carries a stored Message-ID. New delivery states: accepted, delivered, bounced, unknown. New `bounced` status. New endpoint `POST /api/email/events` (protected by `EMAIL_WEBHOOK_SECRET`) for bounce and delivery reports. "Delivered" still counts as **not confirmed** | Checked live: wrong secret refused; "delivered" kept it unconfirmed; a bounce marked it bounced and told the candidate; a late "delivered" couldn't undo the bounce |

### Reliability

| Problem | Fix | Proof |
|---|---|---|
| **Runs stuck in "Preparing" forever** after an API crash or restart (MX-12) | A sweeper checks every minute. It resumes an abandoned run (up to twice), then ends it with "Nothing was sent. You can start again." | Checked live: both cases worked |
| **NEW: browser lost after pressing Submit** (found while testing; it predates this work) | The run was handed back in one database step and the submission closed in a second. A crash in between left the submission stuck in "submitting" forever. Both now happen in one step | Reliability suite went from 60/61 to 61/61 |
| **NEW: the new proxy hung when shutting down** | It now closes open connections | Security suite completes |
| **10 foreign keys had no database index** (MX-26) | Migration `0029_indexes.sql`, plus an index for the sweeper | 0 unindexed foreign keys left |
| **Backups never tested** (MX-33) | New `deploy/restore-test.sh`: dumps the database like `backup.sh`, restores it into a fresh database, and compares every table | Passed on a local copy: 43 tables equal, 30/30 migrations |

### Forms and screens

| Problem | Fix | Proof |
|---|---|---|
| **"Emergency Contact Number" got the candidate's own phone** (MX-13) | Questions about someone else (emergency contact, parents, spouse, guardian, alternate number, references) never get the candidate's own name, phone or email, whether by rule, AI or phone-box guess. Only an answer saved for that exact question is used | 8 new checks. They fail without the fix |
| **"My applications" claimed MATRIX had never submitted anything** (MX-11) | Accurate notice, plus a badge per application: *Sending*, *Sent, not confirmed*, *Received*, *Send failed*, *Bounced*. The run page shows *delivered* and *bounced* too | Build and typecheck pass |

### Process

| Problem | Fix |
|---|---|
| **No CI** (MX-18) | `.github/workflows/ci.yml` runs on every push and pull request: frontend build and form tests, Rust tests, dependency audit, migrations on an empty database, browser security tests, ATS regression, and an API smoke test. **Not yet run on GitHub**, because nothing is pushed |

---

## 2. Test results (final run of each)

| Suite | Passed | Failed |
|---|---|---|
| Rust unit tests (`cargo test`) | 170 | 0 |
| Form filler fixtures | 91 | 0 |
| Browser security (new) | 114 | 0 |
| ATS regression | 113 | 0 |
| API smoke | 101 | 0 |
| Browser end-to-end | 90 | 0 |
| Reliability end-to-end | 61 | 0 |
| Feature smoke | 131 | 0 |
| AI drafting end-to-end | 35 | 0 |
| Extension end-to-end | 45 | 0 |
| Limits end-to-end | 20 | 0 |
| **Total** | **971** | **0** |

Not run: Google sign-in and Telegram suites (areas not touched), and the live-AI suite (it needs real AI keys).

All tests ran locally against mock employer sites, mock AI and a mock mail server. Runs that failed first were down to test setup (the wrong AI mock, Docker Desktop dropping connections), except the two real bugs listed above, which were fixed.

---

## 3. ATS support levels (honest)

Levels: 0 not detected · 1 detected · 2 form reached · 3 form understood · 4 filled and validated · 5 upload verified · 6 multi-step done · 7 real submission confirmed.

| ATS | Level | Holding it back |
|---|---|---|
| Keka | 4 | Upload acceptance not proven; robot check needs the candidate; no real submission |
| Custom employer forms | 4 | Upload proven on some forms only; no real submission |
| Workable | 3 | Every page has company questions only the candidate can answer |
| Lever | 3 | Only one live form tested |
| Workday, iCIMS, AIS, Google Forms | 1 | Need the candidate's own sign-in |
| Greenhouse, SmartRecruiters, Ashby | 1 | Recognised only; no form opened |
| 12 others (Taleo, Jobvite, BambooHR…) | 0 | No code |

**Nothing is at level 7. Production-supported ATS: 0.**

---

## 4. Files changed or added

**New:**
- `worker/egress.mjs`: the browser's security proxy
- `server/src/routes/email_events.rs`: bounce and delivery endpoint
- `server/migrations/0029_indexes.sql`, `0030_email_delivery.sql`
- `deploy/restore-test.sh`: restore drill
- `.github/workflows/ci.yml`: CI
- `scripts/egress-e2e.mjs`, `scripts/fixtures/forms/other-person.html`: tests
- `docs/v2/`: 11 reports, including this one

**Changed:**
- Server: `factcheck.rs`, `answer_drafts.rs`, `config.rs`, `mailer.rs`, `submissions.rs`, `llm.rs`, `auth.rs`, `models.rs`, `main.rs`, and in `routes/`: `agent.rs`, `worker.rs`, `extension.rs`, `applications.rs`, `auth.rs`, `admin.rs`, `mod.rs`
- Worker: `guard.mjs`, `main.mjs`, `probe.mjs`, `Dockerfile`
- Form filler: `extension/fill.js`
- Web app: `src/pages/Applications.tsx`, `src/pages/AgentRun.tsx`, `src/types/index.ts`, `src/services/api.ts`
- Config: `docker-compose.yml`, `deploy/.env.production.example`, `server/Cargo.lock`
- Tests: `scripts/fill-fixtures.mjs`, `scripts/browser-e2e.mjs`

**Compatibility:** nothing was removed. The API gains one field and one endpoint. Both migrations only add things. Start-up is stricter about half-filled mail settings.

---

## 5. What is still open

### Blocking production
1. **Nothing is committed or pushed**, including the earlier uncommitted work the audit flagged (MX-06). CI has never run.
2. **0 confirmed real submissions.** A supervised pilot with real, approved applications is needed.
3. **No email provider is connected** to the bounce endpoint, so bounces won't appear in production until one is.
4. **One AI key, about 100 requests a day for everyone, no second provider** (MX-05).
5. **Privacy items** in `docs/DPDP-REVIEW.md` (privacy notice, consent record, 18+ statement).
6. The production server hasn't been inspected.

### Done in Phase 2 (ATS automation engine, December 18–19)
Adapter framework with 9 vendors plus the employer's own forms · the explicit state machine (worker-enforced, server-derived `pipelineState`, shown on the run page) · shadow DOM and guarded multi-step in the cloud browser · per-ATS analytics with numerator, denominator, sample size and Wilson intervals · evidence-based support levels and production qualification · 6 new vendor mocks and 59 new regression checks · `scripts/test-all.sh` (every suite, isolated, in one run). See `ATS-IMPLEMENTATION-REPORT.md`.

### Still not started
An audit table of every state change (states are derived, not logged one by one) · an ATS performance page in the UI (the data is at `GET /api/admin/ats-analytics`) · an application detail page.

### Smaller known issues
No AI budget in money (MX-24) · slow Gemini fallback (MX-09) · one worker at a time (MX-17) · a robots.txt network error skips a source for the whole crawl (MX-23) · "enter the emailed code" pages read as errors (MX-28) · the admin crawl request stays open for the whole crawl (MX-29) · API smoke fails on a used database (MX-25) · per-IP limits are per process · the bounce endpoint's reply miscounts one rare case · the cover-letter check still mixes candidate and job numbers.

---

## 6. Next steps, in order

1. Get CI green on GitHub (the `cargo audit` failure is fixed in the Phase 2 commit).
2. Deploy using `docs/v2/DEPLOYMENT_CHECKLIST.md` (backup and restore drill first).
3. Send a test email to your own inbox and confirm it arrived.
4. Connect a bounce source (your mail provider's webhook, or a bounce-mailbox reader).
5. Run a supervised pilot: real candidates, real approvals, recording every outcome.
6. Use the pilot's runs and the nightly read-only checks to raise ATS levels from live evidence (`GET /api/admin/ats-analytics` → `qualification`).
