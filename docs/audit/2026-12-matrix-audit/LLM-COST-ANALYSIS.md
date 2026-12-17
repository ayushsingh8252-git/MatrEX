# AI cost and speed

Small samples from 16–17 December 2026, with the real providers and MATRIX's own prompts.

| Call | Sample | Average time | Average cost |
|---|---|---|---|
| Match form labels (Groq) | 4 | 1.5 s | $0.00044 |
| Write an email opening (Groq) | 6 | 1.0 s | $0.00025 |
| Answer a form question (Groq) | 5 | 0.9 s | $0.00025 |
| All Groq calls | 15 | 1.1 s (slowest 2.2 s) | – |
| Read a screenshot (Gemini) | 10 | 6.1 s (slowest 18.3 s) | **Not recorded** |

Dollar figures use the price table in `server/src/observe.rs`. They were not checked against Groq's current price list. A Gemini screenshot call used about 1,200 input and 25 output tokens; MATRIX has no Gemini price, so it reports none.

## What that means (estimates)

| Case | Assumption | Estimate |
|---|---|---|
| One application | 1 label match, 1 opening, 2 answers | $0.0012 plus 2–3 screenshots |
| 1,000 applications | The same | $1.20 plus screenshots |
| One user at every daily limit | 185 calls at $0.00025–0.00044 | $0.05–0.08 a day |

**Cost is not the problem. Quota is.** 100 Groq requests a day is about 25 applications a day for all users together.

## Missing controls

- No daily or monthly spending limit, per user or overall.
- No Gemini price.
- Langfuse is off until its keys are set, so nothing records cost by feature today.
- Answers are not cached. Form labels repeat a lot, so caching their mapping would save the most calls.
