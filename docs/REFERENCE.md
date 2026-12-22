# MATRIX: full reference

Every setting, API route, flow and test in detail. The overview is in the [README](../README.md).

## Run

Requires Docker and Node 20+.

```bash
docker compose up --build -d   # Postgres + API on http://localhost:8080 (migrates and seeds itself)
npm install
npm run dev                    # http://localhost:5173 (proxies /api to :8080)
```

| Command | What it does |
|---|---|
| `npm run build` | typecheck + production build |
| `npm run preview` | serve the production build (also proxies `/api`) |
| `node scripts/api-smoke.mjs` | end-to-end API checks against a running API |
| `node scripts/export-seed.mjs` | regenerate `server/seed/*.json` from `src/data` after editing companies or demo jobs |
| `docker compose logs -f api` | API logs |
| `docker compose down -v` | stop and **delete** the database and uploads |

**Production (one server, HTTPS):** `docker-compose.prod.yml` adds Caddy in front: it serves the built website and the API on one domain with a Let's Encrypt certificate. It also sets secure cookies and turns off the demo jobs. Step by step for AWS EC2: [deploy/EC2.md](../deploy/EC2.md).

### Configuration

| Variable | Where | Default |
|---|---|---|
| `POSTGRES_PASSWORD` | compose | `matrix-dev-only`. Set a real secret outside local development |
| `CORS_ORIGIN` | API | `http://localhost:5173` |
| `COOKIE_SECURE` | API | `true`. Compose sets `false` for plain-http localhost |
| `SESSION_DAYS` | API | `30` |
| `SEED_DEMO_JOBS` | API | Compose sets `true`. Upserts the labelled demo jobs |
| `CRAWL_ENABLED` | API | `true`. Scheduled job discovery |
| `CRAWL_INTERVAL_HOURS` | API | `6` |
| `CRAWL_INITIAL_DELAY_SECS` | API | `30`. First crawl after start-up |
| `CRAWL_DELAY_MS` | API | `1500`. Pause between two requests to the same host (min. 500) |
| `CRAWLER_USER_AGENT` | API | `Mozilla/5.0 (compatible; JobDiscoveryBot/0.1)`. Add a contact URL before running in production |
| `ADMIN_TOKEN` | API | unset. When set (16+ chars), enables `POST /api/admin/crawl` with header `x-admin-token` |
| `SIGNUP_ALLOWED_EMAILS` | API | unset: anyone may create an account. For a closed beta: emails and `@domain` entries, comma-separated; any other sign-up (email or Google) gets 403 "closed beta". Existing accounts are unaffected. It doesn't prove the person owns the address: MATRIX doesn't verify emails |
| `ALERT_WEBHOOK_URL` | API | unset. Operations alerts as a JSON POST `{text, content}` (Slack, Discord, ntfy and the like). `server/src/alerts.rs` checks every minute: database down, cloud browser silent 10 min, runs stuck 10 min, unknown submission outcomes, AI errors, discovery; each problem is sent once, then its resolution. No student data in alerts |
| `ALERT_TELEGRAM_CHAT_ID` | API | unset. The same alerts to a Telegram chat, sent by `TELEGRAM_BOT_TOKEN`'s bot |
| `ALERT_INTERVAL_SECS`, `ALERT_WORKER_OFFLINE_SECS`, `ALERT_QUEUE_STUCK_SECS`, `ALERT_REPEAT_SECS` | API | `60`, `600`, `600`, and a repeat interval for a problem that lasts. Lower only in tests |
| `TELEGRAM_BOT_TOKEN` | API | unset. The token from @BotFather; turns Telegram alerts on. Put it in `.env` (git-ignored) |
| `TELEGRAM_BOT_USERNAME` | API | unset. The bot's username, without `@`. Required with the token |
| `GROQ_API_KEY` | API | unset. Text AI: application email openings and form-label matching. Without a text key the agent uses its template. Put keys in `.env` |
| `GROQ_MODEL` | API | `openai/gpt-oss-120b` |
| `GEMINI_API_KEY` | API | unset. Vision AI: the cloud browser's screenshots (find the Apply button, check the filled form, read the page after Submit) |
| `GEMINI_MODELS` | API | `gemini-2.5-flash,gemini-flash-lite-latest,gemini-flash-latest`, tried in order when one is busy |
| `ANTHROPIC_API_KEY` | API | unset. Text AI on the Claude API instead, used only when `GROQ_API_KEY` isn't set |
| `ANTHROPIC_MODEL` | API | `claude-opus-5-5` |
| `WORKER_TOKEN` | API, worker | unset. Shared secret (32+ characters) of the cloud browser worker; turns on "Fill it for me" |
| `SMTP_URL`, `SMTP_FROM` | API | unset. Mail server and From address for "Send it for me": MATRIX emails an approved application to the company's published address, from "<name> via MATRIX", with the candidate in Reply-To and Cc and the resume attached; at most 10 a day per candidate |
| `CANARY_HOURS` | API | 24. Hours between readiness checks of each company's apply form; 0 turns them off |
| `CANARY_ALERT_CHAT_ID` | API | unset. Telegram chat told when a checked form can no longer be sent or lost fields (needs `TELEGRAM_BOT_TOKEN`) |
| `WORKER_ALLOW_HOSTS` | worker | unset. Tests only: private hosts the browser may open, comma-separated |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | API | unset. Trace AI calls in Langfuse (set both) |
| `LANGFUSE_BASE_URL` | API | `https://cloud.langfuse.com` (EU). The project's region, e.g. `https://us.cloud.langfuse.com` |
| `LANGFUSE_ENVIRONMENT` | API | `development`; `production` with `docker-compose.prod.yml` |
| `LANGFUSE_CAPTURE_CONTENT` | API | `false`. Also send prompts and replies, with emails, phone numbers, links and `Name:` lines masked |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API | unset. Turn on **Continue with Google** (set both). The Google client's redirect URI must be `${APP_URL}/api/auth/google/callback`. Setup: `deploy/EC2.md` |
| `PASSWORD_LOGIN` | API | `false`. Once Google sign-in is on, the login page hides the email and password form; `true` shows both. Without Google the form always shows. `/login?password=1` opens it for accounts whose address isn't a Google account; the password endpoints stay on |
| `APP_URL` | API | `CORS_ORIGIN`. Public frontend address, used in links the bot sends. "View in MATRIX" buttons appear only when it isn't localhost |
| `VITE_API_PROXY` | Vite | `http://localhost:8080` |
| `VITE_API_BASE_URL` | frontend | empty (same origin). Set it only when the API is on another origin |

## API

All routes are under `/api`. Errors are `{ "error": { "message", "fields?" } }`.

| Route | |
|---|---|
| `GET /health` | liveness + DB check |
| `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | session cookie auth (`HttpOnly`, `SameSite=Lax`) |
| `GET /companies`, `/companies/{id}`, `/jobs`, `/jobs/{id}` | public catalog (`/jobs` also returns recently closed listings; the UI hides them) |
| `GET /sources` | how each company's openings are discovered, last check, open count |
| `POST /admin/crawl` | run discovery now (needs `ADMIN_TOKEN`) |
| `GET /me/matches` | match score for every open job, for the signed-in candidate |
| `GET /me/notifications`, `POST /me/notifications/read` | in-app job alerts |
| `GET/PUT /me/profile`, `POST/DELETE /me/resume`, `GET /me/resume/file` | profile + resume (PDF/DOC/DOCX, ≤ 5 MB, checked by content) |
| `GET/POST /me/applications`, `PATCH/DELETE /me/applications/{id}` | tracker. Creating one never contacts the employer |
| `GET /me/saved`, `PUT/DELETE /me/saved/{jobId}` | saved jobs |
| `GET/PUT /me/settings`, `GET /me/activity` | preferences, activity derived from real events |
| `POST /me/resume/review` `{sections?}` | ATS score, slop rate, what to add; for the uploaded file, or for edited sections. Rules only, nothing stored |
| `POST /me/resume/suggest` `{sections}` | AI rewrites (fact-checked) and ideas; needs AI help and "Keep my resume text"; 15 a day |
| `GET/PUT /me/resume/document`, `GET …/document/file`, `POST …/document/reread` | the editable resume text, as a Word file, and read again from the upload |
| `GET/PUT/DELETE /me/telegram`, `POST /me/telegram/link` | Telegram status, pause/resume alerts, disconnect; one-time connect link (valid 15 min) |
| `GET/DELETE /me/extension`, `POST /me/extension/token` | browser extension status, disconnect; a new connection code (shown once, replaces the old) |
| `POST /me/agent/runs/{id}/browser`, `/submit`, `/self`; `GET /me/agent/runs/{id}/shots/{seq}` | cloud browser: fill the form, submit the approved filled form, finish it yourself; step screenshots |
| `GET /auth/providers`; `GET /auth/google?next=`, `GET /auth/google/callback` | the sign-in options this server offers; Sign in with Google (OAuth code flow with PKCE; ends on the page in `next`, or on `/login?error=…`) |
| `GET /stats` | public counts for the landing and login pages: accounts, career pages, open jobs, applications sent (cached for a minute) |
| `GET/POST /me/assistant` | Ask MATRIX: status (AI available, consent, messages used today); send the chat and get the answer as server-sent events (`jobs`, `text`, then `done` or `error`) |
| `GET /me/audit` | what MATRIX did for the candidate and what was sent where (the full log is in `/me/export`) |
| `GET /admin/metrics?days=30`, `POST /admin/retention` | agent funnel, channels, AI, browser, extension and limits; run the screenshot retention job now (need `ADMIN_TOKEN`) |
| `POST /me/agent/runs/{id}/reconcile` | `{"received": true\|false}`: settles an application MATRIX sent but couldn't confirm |
| `GET /admin/readiness` | share of open jobs MATRIX can apply to now, each job counted once, by company and by system (need `ADMIN_TOKEN`) |
| `GET /admin/smtp`, `POST /admin/smtp/test`, `POST /admin/smtp/confirm` | whether email really works: settings, connection, login and a test email, each on its own (need `ADMIN_TOKEN`) |
| `GET /me/agent/runs/{id}/live`, `POST /me/agent/runs/{id}/live/click`; `POST /me/agent/runs/{id}/answers` | live view of the browser during an "I'm not a robot" check, and the candidate's clicks on it; several missing answers at once |
| `POST /worker/claim`, `GET/POST /worker/canary`, `/worker/runs/{id}/step`, `/look`, `/live`, `/submitting`, `/result` | for the cloud browser worker only (`WORKER_TOKEN`) |
| `GET /ext/me`, `/ext/runs?url=`, `/ext/runs/{id}/fill`, `/ext/resume`; `POST /ext/runs/{id}/map`, `/report`, `/confirm` | for the browser extension only (`Authorization: Bearer mxe_…`); acts only on runs the candidate approved |
| `POST /me/agent/runs/{id}/send`; `POST /me/agent/runs/{id}/retry` | MATRIX sends the approved email (needs `SMTP_URL`); answer a hand-off's questions once and fill the form again |
| `GET /me/export`, `DELETE /me` | download all my data; delete the account (password required) |
| `POST /auth/logout-all` | ends every session of the account, this one too (Settings > Sign out of all devices) |
| `GET/POST /me/feedback` | beta feedback: `{kind: problem\|idea\|question\|other, message ≤ 4000, page?, runId?}`, 20 a day; the list shows status and the team's reply. Included in `/me/export` |
| `GET /admin/feedback?status=`, `PATCH /admin/feedback/{id}` `{status, reply?}` | the feedback inbox, open items first, with who sent each; mark seen or resolved and reply (need `ADMIN_TOKEN`). A new message sends an alert without its content |
| `GET /admin/alerts`, `POST /admin/alerts/test` | open and recent operations alerts; send a test alert to every configured channel and say which delivered (need `ADMIN_TOKEN`) |

Every write that carries the session cookie must come from MATRIX's own origin (`CORS_ORIGIN` or `APP_URL`): a foreign `Origin`, or no `Origin` with `Sec-Fetch-Site: same-site|cross-site`, gets 403 (`server/src/csrf.rs`). Worker, extension and admin-token calls don't use the cookie and aren't affected.

### Telegram alerts

1. Create a bot with [@BotFather](https://t.me/BotFather) and put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME` in `.env` next to `docker-compose.yml`.
2. `docker compose up --build -d`. The log shows `telegram: bot @<name> connected`.
3. In MATRIX, open **Settings → Telegram alerts → Connect Telegram** and tap **Start** in the chat that opens.

People can also start in Telegram with no MATRIX account. Messaging the bot shows a welcome screen with **Share my phone number** (Telegram confirms the number is theirs) and **I already have a MATRIX account**. Sharing the number creates an account with no email or password. The bot then asks for a resume (PDF/DOCX, or typed skills), years of experience and up to 5 locations, and sends the best open matches straight away. If the number matches one typed into a website profile, the accounts are not merged, because that number was never verified; the person chooses. `/delete` removes a Telegram-created account entirely, and only disconnects a website account.

The bot long-polls Telegram, so it needs no public URL and works on localhost. Run only one API instance with the token set: two pollers on one bot conflict. New `job_match` alerts are delivered within about 15 seconds of the crawl creating them. Bot commands: `/profile`, `/resume`, `/locations`, `/matches`, `/stop`, `/start`, `/delete`, `/help`.

**Applying from Telegram.** An alert's **Apply** button starts the application agent. The bot follows the run in the chat: it asks for anything missing (the candidate types the answer), shows the email draft or form answers, and waits for **Approve**. Then it sends a Gmail link and the candidate's resume file. The candidate sends the email themselves and taps **I've sent it**, which marks the application Submitted. A week after submitting, and at most three times, the bot asks whether the company replied (**Interview / Rejected / No reply yet**). The same run can be opened on the website at `/agent/<id>`.

### AI-drafted emails

With a text AI key set (`GROQ_API_KEY`, or `ANTHROPIC_API_KEY`), and only for candidates who turn on **AI help** in Settings (off by default, because it sends profile facts to the AI provider), the agent asks the AI to write the opening of each application email, and the live screen shows it as it is written. Only the opening comes from the AI; the greeting, the candidate's details (notice period, CTC and so on) and the signature are filled in from the profile and answer bank. The prompt holds the profile facts and the job's description, marked as data so text copied from a careers page can't steer it. The phone number, email address and resume file are not sent. Before a draft is shown for approval, MATRIX checks that it isn't empty, too long or full of placeholders, and that it names no skill the candidate hasn't listed (skills in the role's title are allowed). A draft that names such a skill is rewritten once, with those words named as off-limits. If a check still fails, if the AI can't be reached, or if it declines, the agent uses the fixed template and says why. Groq is retried once when it is rate-limited. On the Claude API, server-side refusal fallbacks are on (`fallbacks: "default"`).

**Vision.** With `GEMINI_API_KEY` set and the same consent, the API has Gemini read some of the cloud browser's screenshots: to find the button that opens the form when it isn't called "Apply", to check the filled form for errors or empty required fields before the candidate approves it (anything flagged is repeated in the approval message), and to read the page after Submit when it doesn't use the usual "thank you for applying" wording. Gemini's answers are only used when they quote text that is really on the page, and it never presses Submit or sign-in buttons. Busy models (503) are retried and then skipped for the next one in `GEMINI_MODELS`; with none available the browser carries on without AI.

**Ask MATRIX (the assistant, `/assistant`).** With the same key and consent, candidates can chat about their job search. Each message sends the AI the conversation so far (the last 12 turns) and a short snapshot from MATRIX's own data: the candidate's first name, role, experience, locations and skills, which profile details are missing, their applications, and up to 14 open jobs picked for the question (keyword hits, best matches, newest). Phone number, email address and resume file are not sent. The AI recommends jobs by tag, and the page turns each tag into a job card with **Details** and **Auto apply**, so it can only show jobs that exist. It can't apply or send anything itself. Chats are not stored on the server; the page keeps them in the browser tab until it is closed. Each message is recorded in the activity log, and there is a limit of 60 messages per candidate per day. On Groq's free tier (8000 tokens per minute) a burst of questions can be rate-limited; the page then asks the candidate to wait a few seconds.

**Live test with the real providers:** `scripts/ai-live-e2e.mjs` (needs the keys in `.env`, the worker profile and internet; it makes a few dozen small API calls).

**AI tracing.** With the Langfuse keys set, every AI task is one trace (`answer-question`, `write-application-email`, `draft-form-answers`, `write-cover-letter`, `tailor-resume`, `change-resume`, `review-resume`, `match-form-labels`, `find-apply-button`, `check-filled-form`, `read-submit-result`). Inside it, each request to a model is a generation (model, tokens, cost, time to first word; a retry is its own generation) and each check on the reply is a guardrail. `outcome` in the metadata says how it ended, and `prompt_version` changes when the system prompt does. Traces of one agent run share a session. Keep these names stable: dashboards and evaluators filter on them. Langfuse has no price for Groq's `gpt-oss-120b`, so `server/src/observe.rs` holds it; update it when Groq changes its prices. Screenshots and form page text are never sent.

Testing without a real key: `scripts/llm-e2e.mjs` runs a mock Claude API on port 8098. Start the API with `GROQ_API_KEY= GEMINI_API_KEY= ANTHROPIC_API_KEY=test-key-not-real ANTHROPIC_BASE_URL=http://host.docker.internal:8098 docker compose up -d` (the empty values keep the real keys in `.env` out of the mock test), then run `node scripts/llm-e2e.mjs`. Run `scripts/api-smoke.mjs` without the key: it checks the template wording.

### Browser extension

`extension/` is a Chrome extension (Manifest V3) that fills a company's application form with the answers approved on the agent screen. To install it, open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick the `extension` folder. In MATRIX, open **Settings → Browser extension → Make a connection code** and paste the code into the extension with your MATRIX address.

On a company's apply page, click the extension and **Fill this form**. The extension:
- fills the empty fields it recognises from your profile and answer bank, finding labels the way Keka and other Angular forms lay them out as well as linked labels;
- attaches your resume;
- never overwrites what you typed and never fills passwords, captchas or referral fields;
- never presses Submit.

If AI help is on, the labels no rule recognised are sent to the text AI, which only picks which saved answer each label means. The values always come from your answers, and "expected salary" labels are never sent. Every field the extension fills appears on the live agent screen. You check the page, submit it yourself, and click **I've submitted it**. The extension reads only the open tab, and only when you click it (`activeTab`). Its only other access is to your MATRIX address, which it asks for when you connect.

### Cloud browser (one tap)

`worker/` is a headless Chromium (Playwright) that applies on company forms for the candidate:
1. **Fill it for me**, on the agent screen or in Telegram, hands the approved answers to the worker.
2. The worker opens the apply page, clicks **Apply** if the form is behind it, attaches the resume, and fills the form with the same filler as the extension. It sends a screenshot after every action to the live screen. The filled form and the page after submitting also go to Telegram as photos.
3. It checks that the form can really be sent (`worker/readiness.mjs`): nothing required is missing or refused, consent is given, the resume is on the form, and the Submit button works, or waits only for the robot check. A form that fails this never reaches approval. Then it stops. Nothing is submitted until the candidate taps **Submit it**.
4. The worker then fills the form again, checks that the same fields were filled as in the approved screenshot, and presses Submit once. Pressing isn't proof: the application counts as sent only when the page confirms it.

**"I'm not a robot" checks.** MATRIX never answers these itself. A form with a reCAPTCHA, hCaptcha or Turnstile box is still filled. After **Submit it**, the agent screen shows a live, clickable view of the worker's browser, and Telegram sends an **Open the live view** link. The candidate ticks the box there, and solves any picture puzzle. The worker presses Submit as soon as the check passes. If it isn't done within `HUMAN_CHECK_SECONDS` (default 240) or the run is stopped, nothing is submitted.

**Consent.** A required "I agree to the privacy policy" box is ticked only if the candidate allowed it: once for all forms (Settings → Application answers) or for that exact text, when the form asks. The approval names every box ticked. Bonds, fees, background checks and marketing are never covered by it.

**Questions.** When a form requires something MATRIX has no answer for, the candidate gets the question with the form's own choices, date or number box. The answer must fit the form, is saved, and the form is filled again. An answer about the job itself ("Position") is kept for that application only. The same question is asked at most twice in one run. Answers are used in this order: profile and saved answers, the candidate's own answer to the same question, an AI draft (open questions only, shown before approval), then asking. Dates and facts are never drafted.

**Sign-in pages.** MATRIX never signs in. When a form is behind a sign-in, the worker looks for an official address: the one the job's own Apply button writes to, or an applications mailbox on the company's own domain, named on its page. With one, MATRIX writes an email instead, which goes out only after approval, and later applications to that company use it for 45 days. Without one, the run is `AUTH_REQUIRED`: the candidate signs in and the extension fills the form.

**What was sent.** Table `submissions` keeps one row per attempt: job, employer, page, system, method, resume fingerprint, approval, status, evidence. The database allows one live attempt per application, so nothing is sent twice, even after a crash or a double tap. If the page doesn't confirm, the status is `submitted_unverified`: the candidate says whether a confirmation arrived, and nothing is sent again until then. An email the mail server accepted also stays unverified until the company answers. If the resume changes after approval, Submit isn't pressed.

**States.** `server/src/run_state.rs` lists every allowed move. A run reports `state` (`QUEUED`, `PREPARING`, `NEEDS_INPUT`, `AUTH_REQUIRED`, `NEEDS_USER`, `AWAITING_APPROVAL`, `READY`, `SUBMITTING`, `SUBMITTED`, `FAILED`, `BLOCKED`, `CANCELLED`) and `submissionState` (`FILLED`, `READY`, `APPROVED`, `SUBMITTING`, `SUBMITTED_UNVERIFIED`, `SUBMITTED_VERIFIED`, `FAILED`, `BLOCKED`).

The worker also hands back, with nothing submitted, when the form changed. It never opens private or internal addresses, and it runs on its own Docker network with no route to the database.

**Nightly readiness audit.** Once a day (`CANARY_HOURS`), when it has no candidate work, the worker checks one open job of each company without an application email, one company at a time. It opens the form, cuts the browser's network, fills the form with a made-up profile and judges it as above. Nothing can be sent. `GET /api/admin/readiness` turns the results into shares of the open jobs: ready, robot check only, needs the candidate's answers, email, sign-in, blocked, failed. A company's result stands for its other open jobs on the same system. A form that could be sent and now can't, lost fields, or asks something new is logged and shown in `GET /api/admin/metrics` (`canary`). With `CANARY_ALERT_CHAT_ID` set, it also goes to that Telegram chat.

**Is email working?** Having `SMTP_URL` proves nothing. `GET /api/admin/smtp` connects and logs in without sending. `POST /api/admin/smtp/test` with `{"to": "you@example.com"}` sends a test with an attachment. Delivery counts only once you confirm the code from the inbox with `POST /api/admin/smtp/confirm`. Credentials are never shown.

Run it with `WORKER_TOKEN` (32+ characters) in `.env` and `docker compose --profile worker up --build -d`. "Fill it for me" appears once the worker is polling. Test: `scripts/browser-e2e.mjs` runs a fixture careers site and a mock Bot API (the command is in the file's header).

**Watch it apply without sending anything real.** Add `WORKER_ALLOW_HOSTS=host.docker.internal` to `.env`, restart the stack, and run `node scripts/demo-site.mjs`. It adds three practice jobs (search "Practice"), and the applications they receive are printed in that terminal. "Practice: Support Engineer" has an "I'm not a robot" box to tick in the live view. Stop it with Ctrl+C, which removes the practice jobs.

Testing:
- `node scripts/ats-regression.mjs` runs the worker's own code on copies of real forms (four Keka tenants, Codezeros, Rlogical, Seaflux, Apexon, Civica, Albiorix, Zignuts, Sufalam), in the `matrix-worker` image with no network.
- `node scripts/fill-fixtures.mjs` runs the filler on smaller forms.
- `node scripts/reliability-e2e.mjs` covers sign-in, unconfirmed and duplicate submissions, the readiness audit and the SMTP checks (the command is in its header).

`node scripts/extension-e2e.mjs` runs the filler against fixture forms in jsdom and the extension's flow against the API.

### Limits, audit and retention

- **Limits:** 20 agent runs a day per candidate; 3 applications to one company in 30 days; 10 cloud-browser form fills a day; 30 AI label matches a day.
- **Audit:** every start, approval, application sent (with where it went), AI use, consent change and limit hit is audit-logged. Candidates see theirs in Settings and in their data download. Deleting an account keeps only anonymous "what happened when" rows.
- **Retention:** cloud-browser screenshots are deleted 30 days after the run ends, by an hourly job.
- **Metrics:** `GET /api/admin/metrics` shows the agent funnel and where runs stop.
- **DPDP:** [docs/DPDP-REVIEW.md](DPDP-REVIEW.md) covers the data inventory, what is in place and what is still open.

Test: `ADMIN_TOKEN=e2e-admin-token-0123456789 docker compose up -d`, then `node scripts/limits-e2e.mjs`.

Testing Sign in with Google without Google: `scripts/google-e2e.mjs` runs a mock Google on port 8096 and checks the redirect (PKCE, state cookie), the code exchange, new, returning and linked accounts, refusals (cancel, wrong state, unverified email, conflict, failed exchange, unsafe `next`), deleting a Google account, the public counts and the admin account metrics. Start the API with `GOOGLE_CLIENT_ID=e2e-client.apps.googleusercontent.com GOOGLE_CLIENT_SECRET=e2e-google-secret GOOGLE_AUTH_URL=http://host.docker.internal:8096/auth GOOGLE_TOKEN_URL=http://host.docker.internal:8096/token GOOGLE_USERINFO_URL=http://host.docker.internal:8096/userinfo ADMIN_TOKEN=e2e-admin-token-0123456789 docker compose up -d`, then run `node scripts/google-e2e.mjs` (or `node scripts/google-e2e.mjs https://<host>` against an HTTPS deployment).

Testing the bot without Telegram: `scripts/telegram-e2e.mjs` runs a mock Bot API on port 8099. Start the API with `TELEGRAM_BOT_TOKEN=123456:e2e-test-token-not-a-real-bot-token-000 TELEGRAM_BOT_USERNAME=matrix_test_bot TELEGRAM_API_BASE=http://host.docker.internal:8099 docker compose up -d`, then run `node scripts/telegram-e2e.mjs`. Leave `TELEGRAM_API_BASE` unset in real use.

Security: Argon2 password hashes; random 256-bit session tokens, stored only as SHA-256; failed logins rate-limited per email; unknown emails take as long as wrong passwords; uploads stored under random keys outside the web root.

## Routes

| Route | Page |
|---|---|
| `/` | Landing page |
| `/dashboard` | Candidate dashboard |
| `/jobs`, `/jobs/:id` | Job discovery (search, 8 filters, sorting) and job detail |
| `/companies`, `/companies/:id` | Vadodara company directory and company profile |
| `/applications` | Application tracker (7 statuses, timeline) |
| `/profile` | Resume upload UI and editable candidate profile |
| `/assistant` | Ask MATRIX: chat about jobs, your profile and applications; job cards with Auto apply |
| `/settings` | Notifications, saved answers, AI help, Telegram, extension, activity log, data export, logout, account deletion |
| `/login` | Sign in / sign up with email or Google (`?mode=signup`, `?next=/path`, `?error=google_…`) |

Workspace routes require an account. Signed-out visitors are sent to `/login?next=…`.

## Job discovery

Each company has one source in `server/seed/job-sources.json`, checked by hand against its official careers page:

| Kind | Read from | Companies |
|---|---|---|
| `ashby`, `keka`, `lever`, `workable`, `workday` | the public job feed of the hiring platform the company's careers page links to | Matrix Comsec, Prakash, Allata, Civica, Mastercard, MRI, Sophos |
| `jsonld` | schema.org `JobPosting` data on the careers page | Atyantik |
| `links` | job pages linked from the careers page | WOVV, Spaculus, Svaapta, Pavans |
| `manual` | not read automatically; the UI says so and links to the career page | the other 9 |

Rules the crawler follows:

- **Official sources only**, and only openings in Vadodara (or with no location stated).
- **robots.txt is obeyed.** Pavans' job pages are on a host that disallows crawlers, so only the titles shown on pavansgroup.com are used.
- **Polite:** one request at a time per host, 1.5 s apart, 30 s timeout, 6 MB response cap.
- **Nothing is invented.** Experience, work mode and skills come from the listing text; unstated experience stays "not stated". Salary is not guessed.
- **Expiry:** a listing missing from its source is closed on the next run; one past its "apply by" date is closed; closed listings nobody saved or applied to are deleted after 60 days. If a source suddenly returns nothing, that is treated as a failure and nothing is closed.

Run a crawl by hand:

```bash
ADMIN_TOKEN=$(openssl rand -hex 24) docker compose up -d
curl -X POST -H "x-admin-token: $ADMIN_TOKEN" http://localhost:8080/api/admin/crawl
```

## Matching

`server/src/matching.rs` (and its browser copy `src/lib/matching.ts`, used for the signed-out preview) scores skills 60 · experience 20 · location 10 · role 10. Skills are compared through one shared dictionary (`server/src/skills.rs`), so "ReactJS" on a resume matches "React" on a job. A listing with no stated experience gets a neutral experience score.

Uploaded PDF and DOCX resumes are read once to find skills; only the skill names are stored, not the text (unless "Keep my resume text" is on). PDFs are read with Poppler's `pdftotext` (in the image), which keeps words, bullets and columns together; `pdf-extract` is the fallback. The candidate chooses which suggested skills to add. Legacy `.doc` files and scanned PDFs are stored but not read.

After each crawl, new listings are scored for every candidate with job alerts on; matches at or above their threshold appear in the bell menu.

## Structure

```
server/           Rust API (axum + sqlx + Postgres)
  migrations/     SQL schema
  seed/           companies.json, demo-jobs.json (generated by scripts/export-seed.mjs)
  seed/job-sources.json  where each company's openings are read from
  src/crawler/    discovery: polite fetcher (robots.txt), source adapters, normalisation, scheduler
  src/routes/     auth, catalog, account, applications, resume, discovery
  src/matching.rs, skills.rs, resume_parse.rs
scripts/          export-seed.mjs, api-smoke.mjs
src/
  types/          Domain types (Company, Job, Candidate, Application, …)
  data/           Companies (researched), demo jobs, demo candidate for the signed-out preview
  services/api.ts REST client for the MATRIX API
  lib/            Pure business logic: matching, job filters, formatting, dates
  store/          Session-aware state: loads the signed-in user's data from the API
  hooks/          useAsync, useCatalog, useDocumentTitle
  components/
    ui/           Design-system primitives (Button, Badge, Card, Form, Modal, …)
    layout/       Marketing + app shells, sidebar, topbar
    landing/      Landing page sections
    jobs/ companies/ applications/ dashboard/ profile/
  pages/          Route components (code-split)
```

## Data integrity

- **Companies** (`src/data/companies.ts`): 20 companies with a Vadodara presence, researched on 5 Dec 2026 from each official website. A career-page URL is filled in only if it is linked from the official site *and* loaded during research; otherwise it is empty and marked **"Career page not verified"**. Each record lists its verification sources.
- **Live jobs** (`verification = 'live'`): read from the official source and labelled **Official source**, with a link to the original listing and when it was last checked.
- **Demo jobs** (`verification = 'demo'`): simulated and labelled **DEMO DATA**. Once live listings exist they are hidden unless you tick "Include demo listings"; the static website preview (no API) shows only these.
- **Applications**: real records in the user's own tracker. MATRIX has not sent anything to any employer; status changes are the candidate's own notes.

## Next

The application agent is built end to end: phases A–H in [docs/APPLY-AGENT-PLAN.md](APPLY-AGENT-PLAN.md) cover everything from the application package to the live agent screen, the extension, one-tap apply and the DPDP controls. Before launch, the open items in [docs/DPDP-REVIEW.md](DPDP-REVIEW.md) remain: privacy notice, 18+ declaration, grievance contact, breach runbook and processor agreements. Email delivery for alerts needs a mail provider and a sender domain first.
