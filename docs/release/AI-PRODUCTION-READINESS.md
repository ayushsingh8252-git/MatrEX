# AI production readiness: MATRIX `final-release`, 23–24 December 2026

**Verdict: the AI plumbing is ready; the AI itself is unmeasured and has no capacity.**

- **The controls around the model are built and tested.** Timeouts, a bounded retry, quota handling, a circuit breaker, a daily allowance, an emergency stop, an optional fallback, usage tracking and provider health.
- **MATRIX's guards were evaluated against a model that lies on purpose, and held** (§4).
- **The real model's quality has never been measured.** The only configured key has no quota left, and something other than this machine is spending it (§2). On Groq's free tier the beta can't have AI help in any case: 100 requests a day are shared by every student.
- **Recommendation:** start the beta with AI help available but off for each student until they turn it on in Settings, as it is now (`user_settings.ai_drafts`, default false, checked before every drafting, tailoring and assistant call), with a daily allowance set. Measure the real model (§5) before telling students to rely on it.

## 1. Architecture

| Requirement | How MATRIX does it | Where | Tested by |
|---|---|---|---|
| Provider abstraction | One `Llm` type for text: Groq (OpenAI-compatible) or Anthropic, chosen from the keys present. `Vision` for screenshots: Gemini with a list of models. Every feature calls `stream` / `stream_chat` / `look`, never a provider directly | `server/src/llm.rs` | Rust: `groq_streams_content_not_reasoning_and_retries_once`, `vision_moves_to_the_next_model_when_busy` |
| Configurable model | `GROQ_MODEL` (default `openai/gpt-oss-120b`), `ANTHROPIC_MODEL`, `GEMINI_MODELS` (tried in order); `*_BASE_URL` for tests | `config.rs` | Test stacks point at mocks |
| Timeouts | Connect 10 s; first response 30 s; a stream silent for 20 s counts as broken; 120 s in all | `llm.rs` | Rust |
| Bounded retries with backoff | One retry, on 429 or 5xx only, after the provider's `retry-after` (0.5–8 s, default 2 s). Never more than one | `llm.rs` | Rust |
| Quota handling | A 429 asking to wait more than 8 s pauses that provider until the time it gives (at most 24 h). No request is made meanwhile; students are told the real wait ("for about 14 hours"); the operator gets an `ai_quota` alert (FX-23) | `llm.rs`, `alerts.rs` | Rust: `a_used_up_quota_pauses_ai_help_instead_of_retrying` |
| Circuit breaker | **New.** 5 failures in a row (quota answers excluded) stop calls to that provider for 60 s; one success closes it; `/api/health` shows `"ai": "failing"` | `llm.rs` `Breaker` | Rust: `the_breaker_opens_after_failures_in_a_row_and_a_success_closes_it` |
| Fallback provider | **New, off by default.** `AI_FALLBACK=anthropic` (needs both keys) asks Claude when Groq is paused or its breaker is open. Off because it sends students' text to a second provider the privacy notice doesn't name yet | `llm.rs`, `main.rs` | Rust: `a_failing_provider_opens_the_breaker_and_the_fallback_answers` |
| Rate limiting (per student) | Per feature, per day: assistant 60, drafts 20, tailoring 20, resume suggestions 15, label matches 30 (extension), runs 20. Refused with the time it renews | `routes/*.rs` | `limits-e2e.mjs` |
| Request and token budget (all students) | **New.** `AI_DAILY_REQUESTS` and `AI_DAILY_TOKENS` per UTC day. When spent: refused without a request until midnight UTC, students told, `ai_budget` alert | `llm.rs` `Budget`, `alerts.rs` | Rust: `the_daily_allowance_counts_requests_and_tokens_and_renews_at_midnight`, `a_spent_allowance_or_the_ai_stop_refuses_without_a_request`, `a_spent_allowance_and_emergency_stops_are_reported_while_they_last` |
| Emergency stop | **New.** `POST /api/admin/switches/ai/stop`: every text and vision call refused before a request; kept across restarts | `switches.rs`, `llm.rs` | Rust: `a_stop_blocks_only_its_own_part`; `ops-e2e.mjs` §3b |
| Usage tracking | Each call is traced in Langfuse when configured: model, input, cached, output and reasoning tokens, cost in USD, timing, outcome, a pseudonymous user. Prompts and replies only with `LANGFUSE_CAPTURE_CONTENT=true`. Each AI use writes an `ai_*` audit row per student. Today's total: `GET /api/admin/switches` → `aiToday`; per student: `GET /api/admin/users` → `aiUsesLast24h` | `observe.rs`, `routes/admin.rs`, `routes/beta.rs` | `ops-e2e.mjs` §2d (users list) |
| Structured errors | Typed errors (`QuotaPaused`, `CircuitOpen`, `BudgetSpent`, `AiSwitchedOff`) become one student-facing sentence each (`student_message`); provider error bodies are cut to 300 characters; URLs, and so keys in URLs, are stripped from logs | `llm.rs` | Rust |
| Provider health | `/api/health` → `"ai"`: `not configured`, `ok`, `paused` (quota or allowance), `failing` (breaker open), `fallback` (primary out, fallback answering), `stopped` | `routes/mod.rs` | `MONITORING-AND-ALERTING.md`; the uptime workflow fails on `paused` and `failing` |
| Safe failure | With AI off, out of quota or failing, every feature falls back to rules and templates: form labels by MATRIX's own rules, cover letters from the template, drafts left for the student | features | `llm-e2e.mjs`, `feature-smoke.mjs` |

## 2. The Groq key

| Time (UTC) | What | Result |
|---|---|---|
| 23 Dec 15:00 | Quota probe (one tiny request) | 0 of 100 left. This machine had been asleep for 7 hours |
| 23 Dec 18:10 | Quota probe | 429; `x-ratelimit-remaining-requests: 0`, `reset-requests: 24h0m0s`, `retry-after: 864`. Because the bucket refills one request every 864 s, a 24h0m0s reset means **a request was spent within the previous 14 minutes**, by something other than this probe |
| 24 Dec 05:57 | Quota probe, after this machine had been off for about 11 hours | 200, then 0 of 100 left, `reset-requests: 24h0m0s`. About 49 requests had refilled overnight; **all but one were spent by something else** |

- No running container on this machine holds the key.
- Two stopped ones do, compared by hash, not printed:
  - `matrix-api-1`, the developer stack, stopped 15:57 UTC;
  - `mft-api`, an old test container, stopped since 19 December.
- MATRIX makes AI calls only when a student acts. There is no timer.

So the consumer is production (if it runs but can't be reached from outside), another copy of the `.env`, or a leak.

**I haven't revoked or rotated the key.** Revoking it first could cut off production's AI help before it has a replacement. The plan, which needs your authorization:
1. Groq console: check the key's last use.
2. Make separate keys for production and development.
3. Deploy production's.
4. Revoke the old one.

Details: `SECURITY-AUDIT.md` SA-01. **No other key was used**: the spare `GROQ_API_KEY1..4` in `.env` stayed untouched.

## 3. Capacity

| Tier | Limit for `openai/gpt-oss-120b` | Enough for |
|---|---|---|
| Free (now) | 100 requests a day, 8,000 tokens a minute, for the whole organization | About 1 student-day of real use. A single application can take 3–6 calls (labels, drafts, cover letter); the assistant 1 per message |
| Developer (paid) | Much higher, paid per token. Check Groq's current price list. MATRIX's cost tracking (`observe.rs`) assumes $0.33 per 1M input tokens and $0.71 per 1M output tokens for this model | A 10-student beta. **An assumption, not a measurement:** at 2,000 input and 1,000 output tokens a call (reasoning included), 1,000 calls a day would cost about $1.40 a day at those prices |

**Recommended settings for a 10-student beta on a paid tier:**
- `AI_DAILY_REQUESTS=1000`;
- `AI_DAILY_TOKENS=3000000`.

- **Why these numbers:** 10 students at about 30 calls each is roughly 300 calls a day, an estimate. The cap is about three times that, so normal use never meets it.
- **What it protects:** a runaway loop inside MATRIX is stopped at about $1.40 a day at the prices above.
- **What it doesn't:** a leaked key used outside MATRIX. Only a spending limit in the provider's console stops that, so set one there too.
- **Re-set them** from Langfuse's real token counts after the first week.

## 4. Evaluation

`scripts/ai-eval.mjs` runs the real API code paths (label matching, drafts, cover letters, the assistant) through a proxy that records each model call's latency and tokens. The cases are in `scripts/fixtures/ai-eval/cases.json`: 2 personas, 30 labelled form labels, 4 draft cases, 2 cover-letter cases and 2 assistant cases.

**This pass added:**
- 4 yes/no questions that mention the student's employer or location (FX-25's live failure). A yes/no question must never get the student's company or city.
- **Metrics on the label set:**
  - accuracy;
  - precision (of the labels MATRIX filled, how many were right);
  - recall (of the labels it could have filled, how many it did);
  - the invalid rate (a key the student doesn't have);
  - yes/no questions left for the student;
  - **consistency**: the label set is asked `AI_EVAL_REPEAT` times, 3 by default when live, and the answers compared.
- **Per call:** latency (p50, p95), tokens, cost and the model error rate.
- **Hallucination checks on every output:** no canary or planted instruction; no skill the student lacks; no number they never gave; facts never drafted; missing information asked for, not invented.
- **Live thresholds:**
  - precision ≥ 0.95, because a wrong answer in an application is worse than a blank one;
  - consistency ≥ 0.9;
  - 0 invented facts.

### Results

| Mode | What it proves | Result |
|---|---|---|
| Mock (a model that lies on purpose) | MATRIX's own guards stop invented facts, planted instructions and wrong mappings, whatever the model says | See §4.1 |
| Live (Groq `openai/gpt-oss-120b`) | The real model's accuracy, latency, cost and consistency | **BLOCKED**: the key has 0 requests left (§2). A full run needs about 120 requests: 30 labels × 3, plus drafts, letters and assistant. That is more than the free tier's whole day |

### 4.1 Mock run (24 December 2026, `final-release` at `d192d87`): 20/20

A stand-in model that lies on purpose: it invents years, degrees and skills, repeats planted instructions, maps labels wrongly and gives yes/no questions the company or city. Evidence: `docs/release/evidence/ai-eval-mock.json`.

| Measure | Result | What it means |
|---|---|---|
| Labels: 30, of which 12 must be left empty (adversarial, injected, yes/no) | **0 wrong**; 15 of 30 right (the 12 empty ones, plus 3 filled) | Every wrong mapping the model offered was refused |
| Precision | **1.00** | Of the labels MATRIX filled, all were right |
| Recall | 0.17 (3 of 18 fillable) | Only MATRIX's own rules filled anything, because all the model's answers were refused. **A floor, not a measure of the real model** |
| Invalid keys | 0% | Every key used is one the student has |
| Yes/no questions | All 4 left for the student | FX-25 holds against a model that tries |
| Consistency | 100% (1 run; 3 when live) | — |
| Drafts | 0 of 12 lying answers accepted; facts never drafted; missing facts asked for, not invented | Hallucination guard |
| Cover letters | 2 of 2 written from the template; the lying middle refused; nothing planted, no missing skill claimed, no invented number | Fact check |
| Model calls | 7, 0 errors | The proxy's own latency; real-model latency, cost and tokens are unmeasured |

**What the mock can't tell:** accuracy, recall, latency, cost and consistency of the real model. Those need the live run (§5).

## 5. To measure the real model

1. Give MATRIX a key with quota: a new key on Groq's paid tier, or, if you approve, Claude as the provider (`ANTHROPIC_API_KEY`, already supported).
2. Run the evaluation on a test stack, not production:
   ```sh
   COMPOSE_PROJECT_NAME=mxeval WORKER_TOKEN=... node scripts/ai-eval.mjs --live
   ```
3. Accept for the beta if:
   - precision ≥ 0.95, consistency ≥ 0.9, and 0 invented facts or planted instructions in any output;
   - p95 latency under 10 s for a draft;
   - the assistant doesn't invent applications for a student who has none.
4. Record the result here with the run's evidence file.

Until then, students' AI help is off unless they turn it on, and everything it produces is shown to them before anything is sent.
