# MATRIX: product and system analysis

An end-to-end description of the product: the problem it solves, how it is built, how data and requests flow, what is known to be weak, how it fails, and what to improve next.

> Basis: the repository at `main` (52 commits) plus the uncommitted work in the tree on 2026-12-16, and the project's own docs (`README`, `docs/*`). Numbers quoted from the plan docs (match quality, submit rate) were measured by the authors on 2026-12-09/10 and were **not re-run** for this analysis. `cargo` is not installed on this machine, so the Rust tests were not executed. Items marked **[inferred]** are conclusions from reading the code, not observed failures.

---

## 1. Problem statement

**Who:** job seekers in India, starting with Vadodara/Gujarat, many of them freshers and early-career engineers.

**The problem:**

1. **Discovery is fragmented.** Many small and mid-size companies post openings only on their own career page, a hiring platform (Keka, Lever, Workday, Ashby, Workable) or by email. Job boards miss them or list stale and duplicate postings.
2. **Applying is repetitive.** Every company has a different form. Candidates retype the same name, notice period, CTC, address and "why us" answers dozens of times.
3. **Relevance is poor.** Keyword search ranks by title match, not by fit (skills, seniority, city, work mode, pay).
4. **Auto-apply tools are unsafe.** Blind "apply to everything" bots send wrong or invented answers, spam employers, and solve captchas. They can damage a candidate's reputation.
5. **Candidates lose track.** There is no record of what was sent where, no follow-up reminders, and no feedback loop.

**What MATRIX does:** it crawls official career pages only, scores each job against the candidate's profile, drafts or fills the application, **shows it to the candidate, and sends only after explicit approval**. It records exactly what was sent and what proves it arrived.

**Principles:**

- **Human approval gate.** Nothing is submitted without a stored approval.
- **No invented facts.** Every value comes from the candidate, an exact conversion of their answer, or an AI draft they read first.
- **Honest numbers.** A button click is never reported as "applied" without evidence.
- **Privacy by default.** AI help is opt-in; contact details are never sent to the model.

**Success metrics (suggested):**

| Metric | Where it comes from |
|---|---|
| Share of live jobs MATRIX can submit after approval | `worker/probe.mjs` (dry run on real forms) |
| Match quality (top 10 vs gold set) | `cargo test match_quality` |
| Submissions verified vs unverified | `submissions` table |
| Run funnel and stop reasons | `GET /api/admin/metrics` |
| Time from job posting to alert | crawl run vs notification time |

---

## 2. Product surface

| Channel | What it gives |
|---|---|
| **Web app** (React) | Overview, Discover Jobs, Companies, My Applications, Resume, AI Assistant, Reach Out (company contacts), Settings |
| **Telegram bot** | Sign-up by phone share, job alerts, apply, approve, live-view link |
| **Chrome extension (MV3)** | Fills forms on account-only sites (Workday, iCIMS, AIS) page by page; never presses Submit |
| **Cloud browser worker** | Headless Chromium that fills, then (after approval) submits company forms |

**Feature list:** career-page crawler; explainable match score; preference learning ("Not interested", saves); resume parse, ATS score, slop rate and editor; resume tailoring and change-by-instruction; cover letters; AI-drafted application emails; form filling; MATRIX-sent email via SMTP; follow-ups and interview dates; salary and skill-gap insights; memory ("what MATRIX remembers"); saved assistant chats; company contacts with removal page; audit log; data export and delete.

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph Clients
    W[Web app<br/>React 19 + Vite]
    TG[Telegram bot]
    EXT[Chrome extension]
  end
  W & EXT -->|HTTPS| CADDY[Caddy<br/>TLS + static site + /api proxy]
  CADDY --> API[Rust API<br/>axum + sqlx + tokio]
  TG <-->|long poll| API
  API --> DB[(PostgreSQL 17)]
  API --> FS[(uploads volume<br/>resumes, screenshots)]
  API --> CRAWL[Crawler + scheduler]
  CRAWL --> CP[Career pages / ATS feeds]
  API --> GROQ[Groq LLM<br/>text]
  API --> GEM[Gemini<br/>vision]
  API --> SMTP[SMTP]
  API --> LF[Langfuse<br/>OTel traces]
  API <-->|poll with WORKER_TOKEN| WK[Worker<br/>Playwright Chromium]
  WK --> SITES[Company apply forms]
  subgraph net[Isolated Docker network 'browser']
    WK
  end
```

### 3.1 Components

| Component | Tech | Role |
|---|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind 4; code-split pages; SSE for live streams | UI, signed-out demo scoring (`src/lib/matching.ts` mirrors the server) |
| API | Rust, axum 0.8, sqlx 0.8, tokio, reqwest, lettre, scraper | All business logic. About 27k lines of Rust and JS in server, worker and extension |
| Database | PostgreSQL 17, 28 migrations, about 45 tables | Source of truth; migrations run on API start |
| Worker | Node, Playwright Chromium | Fills and submits forms; nightly readiness check; talks to the API only |
| Extension | Manifest V3 JS | Same filler as the worker (`extension/fill.js`) run in the user's own browser |
| Edge | Caddy 2 | Automatic HTTPS, HSTS, CSP `frame-ancestors`, static assets, `/api` reverse proxy (not compressed, so SSE streams) |
| Infra | Docker Compose on one AWS EC2 host; `backup.sh` to S3 | Everything on one machine |
| AI | Groq `gpt-oss-120b` (text), Gemini 2.5 Flash plus fallbacks (vision), Claude as optional text provider | Drafts, label matching, assistant, vision checks |
| Observability | OpenTelemetry to Langfuse; `/api/admin/metrics` | AI cost and latency; funnel metrics |

### 3.2 Backend module map (`server/src`)

| Area | Modules |
|---|---|
| Accounts and security | `auth`, `routes/auth`, `routes/google` (OAuth code flow with PKCE), `audit`, `config` |
| Discovery | `crawler/{fetch,sources,normalize,mod}`, `seed`, `routes/discovery`, `routes/catalog` |
| Matching | `matching`, `skills` (canonical skills, 41 implied pairs, 15 alternative groups), `learn`, `matching_eval`, `insights` |
| Resume | `resume_parse`, `pdf_text`, `resume_doc`, `docx`, `resume_check`, `resume_review`, `ats`, `tailor`, `tailor_change`, `cover_letter` |
| Agent | `routes/agent` (run state machine, about 2000 lines), `run_state`, `submissions`, `apply_email`, `mailer`, `answer_drafts`, `factcheck` |
| Worker API | `routes/worker` (claim, step, look, live, submitting, result, canary), `routes/canary` |
| Extension API | `routes/extension` |
| Channels | `telegram/{api,mod,onboarding,agent_feed}` |
| Intelligence | `llm`, `observe`, `memory`, `followups`, `routes/assistant`, `routes/chats` |
| Contacts | `contacts/{mod,extract}`, `routes/contacts` |
| Compliance | `routes/account` (export, delete), retention jobs |

### 3.3 Background jobs (all in the API process via `tokio::spawn`)

| Job | Cadence | Purpose |
|---|---|---|
| Crawler scheduler | every 6 h (30 s after start) | Read official sources, upsert and close jobs, create alerts |
| Telegram long-poll | continuous | Bot updates and alert delivery (about 15 s after a crawl) |
| Retention | hourly | Delete screenshots 30 days after a run ends |
| Learning | daily | Turn hides and ignored impressions into learned facts |
| Follow-ups | periodic | Mark due follow-ups |
| Insights / market stats | periodic | Salary, skill demand, trends |
| Contacts | daily/weekly | Re-check company contacts; retire unseen ones |
| Canary | every 24 h, run by the worker when idle | Dry-run fill of live forms and compare with the last result |

---

## 4. Key flows

### 4.1 Discovery

1. `job-sources.json` maps each company to a source kind: `keka`, `lever`, `workday`, `workable`, `ashby`, `jsonld`, `links`, or `manual`.
2. The fetcher honours `robots.txt`, sends one request at a time per host with 1.5 s between them, a 30 s timeout and a 6 MB cap.
3. `normalize` pulls skills, experience, work mode and city from the listing text. It does not guess salary. It drops skills and experience shared by nearly all of a company's different roles, which is boilerplate.
4. Only Gujarat cities (or no stated location) are kept. A listing missing from its source is closed. **A source that suddenly returns nothing counts as failed, so nothing is closed.**
5. Source mix today: 105 entries, **67 manual** (not read automatically), 25 `links`, 7 Keka, 2 Workday, and 1 each of Lever, Workable, JSON-LD and Ashby. That is about 38 automated sources.

### 4.2 Matching

Score = relevance 65 (weighted skills plus role kind) + experience 20 + location 15, then multipliers:

- on-site job in an unchosen city ×0.55
- seniority two or more levels away ×0.6
- outside the candidate's field ×0.6
- salary below expectation ×0.75 / ×0.55
- learned preferences, at most ±10 points, always with a reason line

Hidden jobs scale down the matching role kinds (×0.7). Saved and applied jobs give role credit. Every adjustment appears in `MatchBreakdown`, so there is no silent re-ranking.

Measured by the authors: 49.8% → 70.5% on the gold set (210 jobs, 8 profiles); 85.5% with simulated feedback.

### 4.3 Application agent (the core)

```mermaid
stateDiagram-v2
  [*] --> running
  running --> needs_input: missing answer
  needs_input --> running
  running --> awaiting_approval: draft ready
  awaiting_approval --> browser: approve (cloud fill)
  awaiting_approval --> handoff: approve (email/self)
  browser --> awaiting_submit: form filled and readiness passed
  awaiting_submit --> browser: "Submit it"
  browser --> done: evidence of receipt
  browser --> handoff: login / captcha / unknown required field
  handoff --> browser: answers saved, refill
  running --> failed
  running --> cancelled
```

Public states exposed to users (`run_state.rs`): QUEUED, PREPARING, NEEDS_INPUT, AUTH_REQUIRED, NEEDS_USER, AWAITING_APPROVAL, READY, SUBMITTING, SUBMITTED, FAILED, BLOCKED, CANCELLED. They are derived from stored status, worker task, stop code and submission status so the UI cannot disagree with the data.

**Paths for sending:**

| Path | Share of jobs (author's probe, 2026-12-10) | Notes |
|---|---|---|
| Email sent by MATRIX over SMTP | about 21% | Needs `SMTP_URL`/`SMTP_FROM`; Reply-To and Cc the candidate; published address only |
| Form filled and submitted by the cloud browser | about 47% | Image captchas typed by the candidate in the live view |
| Form after the candidate answers questions once | about 8% | Answers saved and reused |
| Account sites, assisted by the extension | about 20% | Workday, iCIMS, AIS: MATRIX never signs in |
| No form found | about 5% | |

**Submission integrity (new, uncommitted):** `submissions` has one live row per application, enforced by a partial unique index. `begin()` requires a stored approval and runs in the same transaction as the claim. Status stays `submitted_unverified` unless there is evidence. An interrupted attempt is left for the candidate to settle (`reconcile_run`). `recover_interrupted` runs at start-up.

**Readiness (new, uncommitted):** `worker/readiness.mjs` decides "ready" from required fields, consent, resume attached and a working Submit button. It does not use "fields filled" alone. The nightly canary now really fills forms with the browser cut off from the network and stores `status`, `codes` and `detail`.

### 4.4 AI safety layers

| Risk | Control |
|---|---|
| Hallucinated skills or facts | `factcheck`: no number, skill, employer, link or email absent from the candidate's facts; one rewrite with those words banned, then a fixed template |
| Prompt injection from career pages | Page text goes in as marked data |
| Vision errors | A Gemini answer is used only if it quotes text actually on the page |
| PII leak to LLM | Name, email and phone stripped; AI is opt-in, off by default |
| Provider outage | Groq retry on 429; Gemini model list tried in order; no AI means templates |
| Runaway use | Per-day limits via `audit::count_today` |

### 4.5 Data model (selected)

`users`, `sessions`, `candidate_profiles`, `user_settings`, `resumes`, `resume_documents`, `tailored_resumes`, `cover_letters`, `companies`, `jobs`, `job_sources`, `crawl_runs`, `applications`, `application_events`, `agent_runs`, `agent_steps`, `submissions`, `answer_bank`, `saved_jobs`, `hidden_jobs`, `job_impressions`, `user_facts`, `profile_history`, `followups`, `market_stats`, `assistant_chats/messages`, `telegram_*`, `extension_tokens`, `form_canaries`, `company_contacts` (+ suppressions, reports, outreach, runs), `audit_log`, `smtp_tests`.

### 4.6 Security and privacy

- **Auth:** Argon2 passwords; 256-bit random sessions stored as SHA-256; HttpOnly, SameSite=Lax cookies; Google OAuth with PKCE; failed-login limiter.
- **Worker isolation:** its own Docker network with no route to Postgres; a host guard blocks private, loopback and metadata IPs; it never logs in and never solves captchas.
- **Tokens:** `WORKER_TOKEN`, `ADMIN_TOKEN` and extension tokens (`mxe_…`) are stored hashed or held in env.
- **Compliance:** the DPDP review is in `docs/DPDP-REVIEW.md`. Export and delete exist; the privacy notice, consent record, grievance contact and breach runbook are still open.

### 4.7 Testing

`cargo test` (unit, plus the `match_quality` floor of 68%); `fill-fixtures.mjs` (24 checks on saved forms); `ats-regression.mjs` (new); e2e scripts against mocks for Groq, Google, Telegram, the extension, the worker and limits; `probe.mjs` for live-form measurement; `api-smoke.mjs`.

---

## 5. What is breaking or fragile now

### 5.1 Known from the repo

| # | Issue | Evidence | Impact |
|---|---|---|---|
| 1 | **A large uncommitted change set** (30 files, +2432/−635), including a new migration (`0028_submissions.sql`), new modules (`submissions.rs`, `run_state.rs`, `apply_email.rs`, `readiness.mjs`) and edits to the core routes | `git status` | Not in version control, not reviewed, and it touches the submit path. A bad merge or machine loss would be costly. The migration is not applied to production until deployed |
| 2 | **Only 38 of 105 sources are automated; 67 are manual** | `job-sources.json` | Most companies show no live jobs, so the catalog and the alerts look thin |
| 3 | **Scope is one city/state** | Crawler keeps Gujarat only; Sophos's 17 India-remote jobs are dropped | Small market, and a narrow product story |
| 4 | **Auto-apply success is unproven in production**: the plan doc says one application had been sent | `IMPROVEMENT-PLAN.md` | The "about 68% submittable" figure is a dry-run ceiling, not an outcome rate |
| 5 | **Submit rate depends on candidate-supplied optional answers** (gender, native place, address); Keka has no "prefer not to say" | `SUBMIT-RATE-PLAN.md` | The rate drops from 77% to 49% without them |
| 6 | **Match gold set is tiny and self-labelled** (8 profiles, tags assigned by reading) | `IMPROVEMENT-PLAN.md` | The quality figure is optimistic; real feedback is not yet used |
| 7 | **AI free-tier risk**: Gemini's free tier may train on inputs, which the consent does not cover | `DPDP-REVIEW.md` | Compliance risk if production runs on the free tier |
| 8 | **DPDP gaps**: privacy notice, consent version, 18+ declaration, grievance contact, breach runbook, key rotation, tested restore, DNS-rebinding egress block | `DPDP-REVIEW.md` "Open" | Legal exposure before public launch |
| 9 | **Docs have drifted**: `REFERENCE.md` still says matching is "skills 60 · experience 20 · location 10 · role 10"; the code and README say 65/20/15. It also says "20 companies" and "9 manual" | Compare with README | Confusion for contributors |

### 5.2 Structural risks **[inferred]**

| # | Risk | Why |
|---|---|---|
| A | **Single point of failure.** One EC2 host runs DB, API, worker and Caddy | No HA and no failover. Backups are a nightly cron dump kept 7 days locally, and the S3 copy is optional |
| B | **API process holds state in memory**: `LoginLimiter`, `LiveMap` (live browser frames), `worker_seen`, `crawl_lock` | A restart drops live views and the limiter. A second instance breaks all of them, the Telegram long-poll (two pollers conflict) and the crawl lock |
| C | **Background jobs are `tokio::spawn` with no durable queue** (`spawn_advance`) | A crash mid-run leaves a run in `running`. On error it is marked failed, but a hard kill leaves it stuck unless a reaper exists. Only submissions have a recovery pass |
| D | **Large files**: `routes/agent.rs` (2015 lines), `worker.rs` (1115), `onboarding.rs` (1256) | Hard to change safely; the state machine logic is spread across routes |
| E | **Form filling is heuristic**: label rules plus AI label matching | Every ATS redesign can silently break a path. The nightly canary detects this but does not self-heal |
| F | **`robots.txt` and ToS exposure**: filling and submitting forms in an automated browser may breach some sites' terms | Business and legal risk, and a reason some sites will block the worker |
| G | **SMTP deliverability**: mail "from <name> via MATRIX" on a new domain | SPF, DKIM and DMARC are not checked by the app. Mail may land in spam. The `smtp_tests` table shows the operator already worries about this |
| H | **Chromium on 1 GB `shm`, one worker** | Throughput is serial. A hung page blocks a candidate's run; the canary has a 90 s timeout but candidate tasks need their own watchdog |
| I | **LLM provider concentration** (Groq for text, Gemini for vision) | Outage or quota means templates only; there is no cost ceiling per user beyond daily counts |
| J | **Panics**: `.expect()` or `unwrap()` appear in non-test code in `llm.rs`, `mailer.rs`, `observe.rs` and others (counts include tests) | Audit which are on request paths |

---

## 6. Failure paths and what happens

| Failure | Current behaviour | Gap |
|---|---|---|
| Career source returns nothing | Run marked failed; no listings closed | Alert only through admin metrics. Add paging or Telegram on 2 consecutive failures |
| Career page layout changes | Parser returns fewer jobs or none | A partial parse (half the jobs) could still close the rest. **[inferred]** Add a drop-ratio guard |
| LLM down or 429 | Retry, then the next Gemini model, then template | Fine. Add a circuit breaker and cost tracking |
| LLM invents a skill | Rejected, rewritten once, then template | Good. Extend to cover letters and tailoring; tests exist for tailoring |
| Worker not polling | `cloud_browser()` is false after 90 s; the UI falls back to the extension or manual path | OK. No alert to the operator that the worker is down |
| Worker dies mid-fill | The run stays in `browser` until a claim times out **[inferred]** | Confirm there is a lease timeout and a reaper |
| Form needs login | State AUTH_REQUIRED; the company's own address is used if the page gives one; email is written instead | Good design |
| Captcha | Candidate ticks it in the live view (4-minute window) | Candidate must be online; the session is lost on API restart |
| Required field unknown | Hand-off with the questions; answers saved and refilled | Date fields are never guessed; custom widgets can still miss |
| Page changes between approval and submit | Refill and diff against the approved screenshot; refuse on mismatch | Good |
| Double tap or retry on Submit | One live submission per application (unique index); `begin` in the same transaction as the claim | Good |
| Submit clicked, no confirmation read | Stays `submitted_unverified`; candidate settles | Honest, but it inflates the "needs your input" load |
| SMTP down or cut off by restart | Email attempt stays unverified; candidate asked whether it arrived | Good. No automatic bounce handling (no inbound mailbox parse) |
| DB not ready at boot | 20 retries at 0.75 s | OK |
| Migration fails at boot | The API refuses to start | No rollback plan, and the migrations are forward-only. 0028 adds a CHECK on `form_canaries.status`, so test it against production-sized data |
| Disk full (screenshots or uploads) | Not handled **[inferred]** | Retention is 30 days; add a disk alert |
| Backup fails | Cron log only | Add a failure notification and a restore drill |
| Telegram token reused by two instances | Poller conflict | Enforce single-instance or use webhooks |

---

## 7. Scope of improvement

### 7.1 Highest priority (do first)

1. **Commit and review the pending work.** Split it into: (a) `submissions` and `run_state`, (b) readiness, (c) `apply_email`, (d) ATS fixtures. Run `cargo test`, `fill-fixtures`, `ats-regression` and the e2e suite before pushing. Then run the migration on a copy of production.
2. **Prove outcomes.** Track per ATS: filled → approved → submitted → verified → replied. Show the verified rate on the admin page. Keep dry-run "ready" separate from real results.
3. **Job-run reaper and leases.** Persist `claimed_at` and `lease_until` for runs. A sweeper moves stale `running`/`browser` runs to `failed` or `handoff` with a clear message.
4. **Close the DPDP open items** that block launch: privacy notice with a version stored at sign-up, 18+ declaration, grievance contact, a paid Gemini tier, a breach runbook.
5. **Operations alerting:** worker heartbeat, crawl failures, backup failures, SMTP health, disk space. Push to Telegram (the canary alert already uses `CANARY_ALERT_CHAT_ID`).

### 7.2 Product and data

- **Coverage:** raise automated sources from 38 toward 50. The biggest block is 50 companies that post only on LinkedIn or Naukri; consider a user-pasted-link flow ("add this job") rather than scraping those. Add a Zoho Recruit adapter.
- **Scope decision:** include "remote, India" roles, or expand beyond Gujarat by city packs.
- **Matching:** grow the gold set from real saves, hides and applications. Add embeddings once the catalog exceeds what dictionaries cover. Report calibration (score vs outcome).
- **Salary:** only listings that state pay are used. Add a candidate-reported pay loop (opt-in).
- **Candidate "answer once":** an onboarding step collects gender, address and native place as optional answers, to lift the submit rate.
- **Outcome feedback:** the follow-up and interview-date features exist; add inbound reply detection (a forwarding address or Gmail read-only OAuth, with consent).

### 7.3 Architecture

- **Move state out of process:** the limiter and live frames into Postgres or Redis. Then the API can run more than one instance and restart without dropping live views.
- **Durable job queue** (Postgres `FOR UPDATE SKIP LOCKED`, or a small queue) for agent advance, crawl and mail. Make steps idempotent.
- **Split `routes/agent.rs`:** state machine, drafting, browser orchestration and email as separate modules. `run_state.rs` is a good start.
- **Typed worker protocol:** a shared schema (JSON Schema or generated types) for `/worker/*` and the extension API, with contract tests.
- **Worker scaling:** a pool of workers with per-host rate limits, plus a per-task watchdog and browser recycling.
- **Egress control:** a firewall or proxy for the worker. This closes the DNS-rebinding gap and also lets the host guard be enforced at network level.
- **Infra:** managed Postgres (RDS) with PITR, secrets in SSM or Secrets Manager, CI that builds and tests then deploys, staging environment, IaC. Add `pg_dump` restore tests.
- **Observability:** structured logs shipped off-host, request IDs, SLOs (crawl freshness, run success, p95 latency), error tracking (Sentry).

### 7.4 Quality and testing

- Run `cargo test`, `npm run build` and all e2e scripts in CI on every push (there is no CI config in the repo).
- Property or fuzz tests for `factcheck` and the normalizer.
- Fixtures for each new ATS and for each canary regression (convert real failures into fixtures).
- Replace the many `expect()` calls on request paths with typed errors.
- Update `docs/REFERENCE.md` (see 5.1 item 9).

### 7.5 Business and risk

- Confirm each target site's terms before automated submission, and keep a per-site kill switch (the canary status `blocked` can feed it).
- Define who pays for LLM and vision usage; add per-user cost caps and an admin cost view from Langfuse.
- Decide the model: B2C free with limits, or a paid tier for unlimited runs.

---

## 8. Suggested roadmap

| Phase | Goal | Exit check |
|---|---|---|
| 0 (now) | Commit and verify the pending work; fix doc drift | All tests green in CI; migration 0028 applied on a staging copy |
| 1 | Reliability: reaper and leases, alerts, backup restore drill | A killed worker or API leaves no stuck run after the lease time |
| 2 | Compliance: DPDP open items, paid AI tiers, key rotation | The checklist in `DPDP-REVIEW.md` is closed or accepted by counsel |
| 3 | Outcomes: verified-submission funnel, reply tracking, real gold set | Dashboard of submitted → verified → replied per ATS |
| 4 | Coverage: more adapters, a "paste a job link" flow, remote-India scope | 50+ automated sources; at least 300 live jobs |
| 5 | Scale: stateless API, durable queue, worker pool, managed DB | Two API instances run without conflicts; a failover drill passes |

---

## 9. How to run and verify

```bash
docker compose up --build -d          # Postgres + API :8080
npm install && npm run dev            # app on :5173
WORKER_TOKEN=<32+ chars> docker compose --profile worker up --build -d
node scripts/fill-fixtures.mjs        # form-filler checks
node scripts/ats-regression.mjs       # readiness / ATS regressions
cd server && cargo test               # incl. match_quality (needs Rust)
curl -H "x-admin-token: …" https://<host>/api/admin/metrics
```

Production: `docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker up -d --build`, with the environment from `deploy/.env.production.example` and the steps in `deploy/EC2.md`.
