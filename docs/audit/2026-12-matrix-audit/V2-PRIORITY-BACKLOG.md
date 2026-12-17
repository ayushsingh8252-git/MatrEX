# Version 2 priority backlog

IDs refer to [KNOWN-ISSUES.csv](KNOWN-ISSUES.csv), which has the evidence and file for each.

## P0: critical blockers

| ID | Work | Effort |
|---|---|---|
| MX-06 | Commit the uncommitted work and migration 0028 | 1 day |
| MX-04 | Correct the email variable names | 1 hour |
| MX-01 | Stop the cloud browser reaching internal addresses | 2–4 days |
| MX-02 | Allow-list of questions AI may answer; real fact check | 3–5 days |
| MX-03 | Refuse links and invented facts in email openings | 1 day |
| MX-05 | Paid AI tier, and limits that match the quota | 1 day |

## P1: required for production

| ID | Work | Effort |
|---|---|---|
| MX-07, MX-08, MX-09 | AI gateway: complete answers, short limits, second provider | 1–2 weeks |
| MX-10 | Bounces, Message-ID, "Sent, not confirmed" | 1 week |
| MX-11 | Remove the false notice | 1 hour |
| MX-12 | Sweeper for stuck runs | 1–2 days |
| MX-13 | Emergency-contact field | 2 hours |
| MX-14 | Never map a label to salary or other sensitive fields by AI alone | Half a day |
| MX-15 | Per-IP limits | 1 day |
| MX-16 | Update serde_json | 1 hour |
| MX-17 | Worker memory and restart policy | 1–2 days |
| MX-18 | Automatic tests on every push | 1–2 days |
| MX-19 | Show which answers unlock more jobs | 2–3 days |
| MX-33 | Test a restore | 1 day |
| – | Privacy notice, consent record, 18+ statement (`docs/DPDP-REVIEW.md`) | 3–5 days, plus legal advice |
| – | Supervised pilot with real applications | 1–2 weeks |

## P2: high-value product work

| ID | Work |
|---|---|
| MX-20, MX-21, MX-22 | Shadow DOM, multi-step forms, the three fields left blank |
| MX-23 | Retry robots.txt |
| MX-24 | Gemini cost and budgets |
| MX-25 | Make the tests independent of each other |
| MX-26, MX-27, MX-29 | Indexes, stale comments, crawl request |
| MX-28 | Recognise "enter the emailed code" pages |
| MX-30 | DNS rebinding (closed by the MX-01 proxy) |
| – | ATS adapters; outcome tracking; several resumes; source manager |

## P3: future

| ID | Work |
|---|---|
| MX-31 | Replace unmaintained crates |
| MX-32 | Tidy the local Docker environment |
| – | More regions and languages, employer features, a mobile app |
