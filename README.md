<div align="center">

# MATRIX

**An AI job agent that finds the right openings, fills the application, and waits for your yes before anything is sent.**

[![Live](https://img.shields.io/badge/live-matrix.ayushships.in-22c55e?style=for-the-badge)](https://matrix.ayushships.in)

![Rust](https://img.shields.io/badge/Rust-axum-000?logo=rust)
![React](https://img.shields.io/badge/React_19-TypeScript-61dafb?logo=react&logoColor=000)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL_17-336791?logo=postgresql&logoColor=fff)
![Playwright](https://img.shields.io/badge/Playwright-Chromium-2ead33?logo=playwright)
![LLM](https://img.shields.io/badge/LLM-Groq_+_Gemini_Vision-f55036)
![Docker](https://img.shields.io/badge/Docker-Caddy_HTTPS-2496ed?logo=docker&logoColor=fff)

**[Open the app →](https://matrix.ayushships.in)**

</div>

---

## What it does

1. **Discover.** A crawler reads openings straight from companies' official career pages every 6 hours. There are no job-board scrapes and no made-up listings.
2. **Match.** Each job is scored against your profile: relevance 65 (your skills, with common ones weighted less, and the kind of role), experience 20 and location 15. Related skills count (MySQL means SQL; Angular counts half for React). The score drops for on-site jobs in cities you didn't choose, for titles far from your seniority, and for the kinds of role you mark "Not interested"; jobs you save teach it what you like. Uploaded resumes are read to find your skills. Quality is checked against a hand-tagged set of live jobs ([plan](docs/IMPROVEMENT-PLAN.md)).
3. **Apply.** An agent drafts the email or fills the company's form in a cloud browser, and streams every step to a live screen.
4. **Approve.** Nothing is submitted until you tap **Submit it**, on the web or in Telegram.

You can use it on the website, in a Telegram bot, or through a Chrome extension.

## Architecture

```mermaid
flowchart LR
    U["Candidate<br/>Web · Telegram · Chrome extension"] -->|HTTPS| C["Caddy<br/>TLS + static site"]
    C --> A["Rust API<br/>axum · sqlx · tokio"]
    A --> DB[("PostgreSQL")]
    A --> CR["Crawler<br/>robots.txt-aware"]
    CR --> CP["Official career pages<br/>Lever · Workday · Keka · JSON-LD"]
    A --> T["Groq LLM<br/>text"]
    A --> V["Gemini<br/>vision"]
    A <-->|"job queue<br/>token auth"| K["Cloud browser<br/>Playwright Chromium"]

    subgraph isolated["Isolated network: no route to the database"]
        K
    end
```

Production runs on one EC2 server with Docker Compose. Caddy issues and renews the HTTPS certificate on its own, and database migrations run when the API starts.

## AI system design

The agent is built so that an LLM mistake can't turn into a wrong application.

```mermaid
flowchart LR
    M[Match] --> D["Draft<br/>LLM"] --> G{"Guardrails"}
    G -->|pass| H["Candidate approves"]
    G -->|fail| F["Fixed template"] --> H
    H --> B["Cloud browser fills form"] --> VC{"Vision check<br/>+ re-fill diff"}
    VC --> S["Candidate taps Submit"] --> R["Read result page"]
```

| Concern | How MATRIX handles it |
|---|---|
| **Hallucination** | Drafts are rejected if they name a skill you don't have. A rejected draft is rewritten once with those words banned, then falls back to a fixed template. |
| **Prompt injection** | Text copied from career pages goes into the prompt marked as data, so it can't steer the model. |
| **Grounded vision** | A Gemini answer about a screenshot is used only when it quotes text that really is on the page. |
| **Grounded chat** | The assistant recommends jobs by tag, and the page turns each tag into a real job card. It can't show a job that doesn't exist. |
| **Human in the loop** | The worker stops at the filled form. Before pressing Submit, it fills the form again and compares it with the screenshot you approved. |
| **Captchas** | MATRIX never solves them. You tick the box in a live, clickable view of the cloud browser. |
| **Privacy** | AI help is off by default and asks for consent. Your phone number, email and resume file are never sent to the model. |
| **Resilience** | When a vision model is busy, the next one in the list is tried, and Groq is retried when rate-limited. Without any AI, the agent still works on templates. |
| **Abuse limits** | At most 20 agent runs a day, 3 applications to one company in 30 days, and 10 cloud-browser fills a day. Every action is written to an audit log. |

## Engineering highlights

- **Rust backend.** An async API built on axum, sqlx and tokio. Passwords are hashed with Argon2. Session tokens are random 256-bit values, stored only as SHA-256 hashes.
- **Polite crawler.** It obeys robots.txt, sends one request at a time per host with 1.5 s between them, and caps responses at 6 MB. If a source suddenly returns nothing, the run counts as failed and no listings are closed.
- **Realtime.** The agent's live screen and the assistant's answers stream over server-sent events.
- **Sandboxed browser.** The cloud browser runs on its own Docker network and refuses private addresses, so it can't reach the database or internal services.
- **Data protection.** Users can export or delete all their data. Screenshots are deleted after 30 days. The [DPDP review](docs/DPDP-REVIEW.md) covers India's data protection law.
- **End-to-end tests.** Each integration is tested against a mock of its outside service: LLM, Google OAuth, Telegram, the extension, the cloud browser and the limits (see [`scripts/`](scripts)).

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4 |
| API | Rust, axum 0.8, sqlx, tokio |
| Data | PostgreSQL 17 |
| AI | Groq (`gpt-oss-120b`) for text, Gemini 2.5 Flash for vision, Claude API as an optional text provider |
| Automation | Playwright Chromium worker, Chrome extension (Manifest V3) |
| Channels | Web, Telegram bot, Google OAuth (PKCE) |
| Infra | Docker Compose, Caddy, AWS EC2, S3 backup script |

## Run locally

```bash
docker compose up --build -d     # Postgres + API on :8080 (migrates and seeds itself)
npm install && npm run dev       # app on http://localhost:5173
```

To add the cloud browser, put `WORKER_TOKEN` (32+ characters) in `.env` and run `docker compose --profile worker up --build -d`.

## Docs

- [Full reference](docs/REFERENCE.md): every setting, API route, flow and test
- [Deploy to AWS EC2](deploy/EC2.md)
- [Application agent design](docs/APPLY-AGENT-PLAN.md)
- [DPDP review](docs/DPDP-REVIEW.md)
