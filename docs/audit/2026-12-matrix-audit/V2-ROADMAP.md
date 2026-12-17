# Version 2 roadmap

Effort assumes one developer who knows the code. Each step ends with a check that can be repeated.

## Next 7 days: make it safe and real

| Day | Work | Done when |
|---|---|---|
| 1 | Review and commit the uncommitted work, with migration 0028 | `git status` is clean; every suite passes from a fresh clone |
| 1 | Correct the SMTP and AI variable names; set `ADMIN_TOKEN` | The SMTP check passes; the test email is in the inbox |
| 2–3 | Block internal addresses for the cloud browser | `guard-test.mjs` blocks every case, redirects included |
| 3–4 | Refuse links and unsupported numbers, employers and degrees; turn the question gate into an allow-list | All planted faults and all 7 leaked questions are stopped |
| 5 | Treat empty or cut-off AI answers as failures; shorten the limits | Scenarios 4, 12a, 12b, 13 and 14 pass |
| 5 | Fix the emergency-contact field, the false notice and serde_json | New fixture and screen check pass |
| 6–7 | Run the suites on every push | A broken change is stopped |

## Next 30 days: prove it with people

| Week | Work | Done when |
|---|---|---|
| 2 | Paid AI tier; second text provider; daily budget | Groq switched off, and drafts still work |
| 2 | Sweeper for stuck runs; "Sent, not confirmed" status | Killing the API never leaves a stuck run |
| 3 | Sending service with your own domain and bounce webhooks | `nobody@example.invalid` shows "Bounced" |
| 3 | Per-IP limits, a tested restore, error alerts, privacy notice and consent | Restore is timed and written down |
| 4 | **Supervised pilot: 5–10 people, 20–30 real applications** | Every application has a recorded outcome |

## Days 31–90

1. ATS adapters, starting with Keka, then custom sites and Workable.
2. Multi-step forms and shadow DOM.
3. Greenhouse, Lever and Ashby, each to the "supported" rule in [V2-ARCHITECTURE.md](V2-ARCHITECTURE.md).
4. More than one browser worker.
5. Matching tuned on real outcomes.

## Do not start yet

- New ATS vendors, before the P0 list is closed.
- Redis, Celery, microservices or a rewrite. No measurement here calls for them.
- Automatic login or captcha solving. Keep both with the candidate.
