# Version 2 architecture

V2 keeps the Rust API, PostgreSQL, the browser worker and the approval gate. All of them work. It changes the parts that failed this audit, one at a time. No rewrite.

```mermaid
flowchart TB
  UI[Web, Telegram, extension] --> API[API]
  API --> DB[(PostgreSQL: data and job queue)]
  DB --> JOBS[Background process: crawl, prepare, sweep, remind]
  DB --> W1[Browser workers, 1..n]
  W1 --> ATS[ATS adapters]
  W1 --> PX[Egress proxy: public addresses only]
  PX --> WEB[Employer sites]
  API --> GW[AI gateway]
  JOBS --> GW
  GW --> P1[Primary text provider]
  GW --> P2[Second text provider]
  GW --> P3[Vision provider]
  JOBS --> MAIL[Email service with delivery webhooks]
  MAIL --> API
  API --> OBJ[(Object storage: resumes, screenshots)]
```

## 1. ATS adapters

| Item | Detail |
|---|---|
| Problem solved | Vendor rules live in four files, so each new ATS risks the others |
| Design | One adapter per vendor: `detect`, `open form`, `fill`, `next step`, `read result`. A generic adapter covers custom sites |
| Also needed | Steps for multi-page forms, shadow DOM, a field-by-field report per attempt |
| Rule | A vendor is "supported" only with a fixture, at least 5 live pages and a confirmed submission |
| Priority, effort | P2, 2–3 weeks. Move Keka first: it has the most evidence |
| Risk | Breaking working sites. The 113 regression checks must pass at every step |

## 2. AI gateway

| Item | Detail |
|---|---|
| Problem solved | No failover, 2-minute hangs, bad answers counted as good, no budget |
| Design | One module in the API, not a separate service. All AI calls go through it |
| Does | Short limits; checks the answer is complete; one retry; second provider; pauses a failing provider; daily budget per user and overall; records tokens, cost and result |
| Keys | One paid account per provider. A second key only for replacing the first, never to get round a limit |
| Fact check | Claims compared with named profile fields; allow-list of questions |
| Priority, effort | P0 for the checks, P1 for the rest. 1–2 weeks |
| Risk | Two providers write differently, so both must pass the same evaluation set |

## 3. Reliable applications

| Item | Detail |
|---|---|
| Problem solved | Stuck runs, unseen bounces, unclear status |
| Design | Move preparation into the same PostgreSQL queue that browser work uses, with leases and a sweeper |
| Statuses | Prepared, Approved, Sent (not confirmed), Delivered, Confirmed, Bounced, Failed |
| Email | A sending service, your own domain with SPF, DKIM and DMARC, and webhooks for bounces |
| Priority, effort | P1, 1–2 weeks |
| Redis or Celery? | **Not needed now.** PostgreSQL already does this job safely for browser work |

## 4. Security

| Item | Detail |
|---|---|
| Problem solved | The cloud browser can reach internal addresses |
| Design | All browser traffic goes through a proxy that resolves the name, refuses private addresses, then connects to that same address. This fixes redirects, mapped IPv6 and DNS rebinding together |
| Also | IMDSv2 required, secrets in a secret manager, admin accounts |
| Priority, effort | P0, 2–4 days |

## 5. Product

| Feature | Gap today | Value | Complexity | Depends on | Priority | Effort | Risk |
|---|---|---|---|---|---|---|---|
| "Answer these 3 questions, unlock 50 more jobs" | Ready jobs drop from 66.3% to 40.0% without optional answers | High | Low | – | P1 | 2–3 days | Asking for sensitive details; keep it optional |
| Honest tracker | One "Submitted" for everything | High | Low | Statuses above | P1 | 1–2 days | – |
| Outcome tracking (replies, interviews) | The real success rate is unknown | High | Medium | Tracker | P2 | 1 week | Reading mailboxes needs consent |
| Several resumes per candidate | One base resume | Medium | Medium | – | P2 | 1 week | More choices at approval |
| Better matching from real outcomes | Gold set of 8 sample people | Medium | Medium | Outcomes | P2 | 1–2 weeks | Too little data at first |
| Source manager | 67 of 105 companies have no automated source | High | Medium | Adapters | P2 | 1–2 weeks | Each site's terms |

## 6. Scale

| Users | What is needed |
|---|---|
| A pilot of up to about 20 | Today's single host, plus the P0 and P1 fixes and a paid AI tier |
| Hundreds | 2–4 workers, a separate background process, object storage, monitoring |
| Thousands | Managed PostgreSQL, several API copies, Telegram by webhook, limits per employer site |

These bands are judgement, not load-test results.
