# AI provider audit

Keys are named by variable only. Per-key results: [GROQ-KEY-HEALTH.csv](GROQ-KEY-HEALTH.csv), [GEMINI-KEY-HEALTH.csv](GEMINI-KEY-HEALTH.csv). Failure tests: [LLM-FAILOVER-TESTS.csv](LLM-FAILOVER-TESTS.csv).

## Short answers

| Question | Answer |
|---|---|
| Keys configured | 5 Groq, 4 Gemini. All different |
| Keys that sign in | 9 of 9 |
| Keys MATRIX uses | **2 of 9**: `GROQ_API_KEY` and `GEMINI_API_KEY` |
| Key rotation | **Does not exist** |
| Failover from Groq to Gemini, or back | **Does not exist** |
| Failover between Gemini models | Works for "busy" and "model not found" |
| All providers down | Applications continue without AI |

## Groq (text)

- 15 of 15 requests succeeded. Average 506 ms, slowest 916 ms, for very short prompts.
- Each account allows **100 requests a day** and 8,000 tokens a minute.
- The remaining-request counters suggest the five keys belong to **three accounts**, so five keys do not mean five times the quota.
- MATRIX can therefore make 100 text calls a day. Its own limits let one candidate make about 185 AI calls a day, so **one active user can use up the day for everyone**.

**Do not solve this by rotating keys across accounts.** That would work around the provider's limit, which your own rules exclude. Move one account to a paid tier instead.

## Gemini (screenshots)

| Model asked for | Result |
|---|---|
| `gemini-2.5-flash` | Works on 3 of 4 keys, answered by `gemini-3.5-flash-lite`. Not found (404) on `GOOGLE_API_KEY2` |
| `gemini-flash-lite-latest` | Works on 4 of 4 keys. Same underlying model |
| `gemini-flash-latest` | No answer in 40 s on 4 of 4 keys. One retry took 27.6 s |

MATRIX gives up after 20 s, so the third model has never helped in these tests. The first two are the same model, so today there is no real fallback.

## Failure tests

21 scenarios, run with MATRIX's real client code against a mock server: **7 pass, 6 gaps, 8 fail**.

| Scenario | What happens | Verdict |
|---|---|---|
| Key refused | Fails at once. No other key is tried | Gap |
| Rate-limited once | Waits 2 s, succeeds | Pass |
| Rate-limited twice, or server errors | Fails after 2 requests | Gap |
| **Groq hangs, or stalls part-way** | Fails after **120 s** | Fail |
| **Groq sends an empty, broken or cut-off answer** | **Treated as success** | Fail |
| Gemini key refused | Tries the same bad key 3 times | Fail |
| Gemini busy | Next model answers | Pass |
| Gemini quota used up | Sends 6 requests before stopping | Fail |
| Wrong model name | Groq fails at once; Gemini tries the next model | Pass |
| Every Gemini model hangs | Gives up after 60 s | Gap |

## When every provider fails

Run end to end with the provider unreachable:

| Feature | Result |
|---|---|
| Email opening | Fixed template, and the candidate is told |
| Unknown form labels, open questions | Left for the candidate |
| Screenshot check | Skipped; rule-based checks still run |
| Apply button that rules don't recognise | Handed to the candidate |
| Ask MATRIX | Shows an error |

No false "submitted" was recorded.

## Fix first

1. Treat empty, broken and cut-off answers as failures.
2. Cut the Groq limit to about 20 s to the first token and 45 s in total. Retry once.
3. Replace the Gemini model list with two models that really differ and answer within 20 s.
4. Stop after a refused key or used-up quota, and wait before trying again.
5. Use a paid Groq tier, with Claude or Gemini as the second text provider.
6. Remove the unused keys from `.env`, or give each a documented purpose.
