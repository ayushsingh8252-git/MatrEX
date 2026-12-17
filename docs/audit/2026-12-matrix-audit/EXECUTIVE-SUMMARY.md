# MATRIX audit: executive summary

16–17 December 2026. No application reached an employer, no project code was changed and no secret is printed in these files.

**MATRIX is a working product with a sound core, and it is not ready for the public.** It finds real jobs, fills real forms and will not send without approval. But email is switched off by a naming mistake, AI can invent facts that pass its checks, the cloud browser has a security hole, and no confirmed application to a real employer was found.

| Measure | Result | Sample |
|---|---|---|
| Automated tests, final run | All pass, except 3 outdated checks | 14 suites |
| Open jobs found | 190 at 33 companies | One live crawl |
| Jobs MATRIX can get ready to send | **66.3%** with a complete profile, **40.0%** with a default one | 190 jobs, from 53 filled pages |
| The same, if the candidate answers extra questions | 78.9% and 72.1% | Same |
| Jobs needing the candidate's own sign-in | 19.5% | 37 of 190 |
| Known fields filled correctly | 90.0% | One 30-field form, 5 variants |
| AI keys that work / that MATRIX uses | 9 / 2 | All 9 tested |

## The 22 questions

**1. What does MATRIX do?** It reads company career pages around Gujarat, scores jobs against a candidate, prepares the form or email, and submits after the candidate approves.

**2. What genuinely works?** Job discovery, matching, form filling on real pages (nothing sent), approval, sending once only, sending email through real SMTP, AI drafting and screenshot reading with real providers.

**3. What only works in mocks?** The final submission on an employer's site, captcha hand-over, Telegram, Google sign-in, resume tailoring, cover letters, Ask MATRIX and recovery from email failures. They may work live; this audit has no proof.

**4. Which ATS are genuinely supported?** None fully. Keka, Workable and Lever partly. Workday, iCIMS and AIS need the candidate to sign in. Greenhouse, SmartRecruiters and Ashby are only recognised. The other 12 on your list have no code.

**5. Which custom forms work?** The live forms of 9 companies were filled: Svaapta, DRC Systems, Codezeros, Rlogical, Seaflux, Apexon, Inferenz, Biztech and Albiorix. The last four need extra answers, and one of Seaflux's four forms kept its Submit button disabled.

**6. Field accuracy?** 135 of 150 known fields (90.0%), and 75 of 80 correctly left blank. One wrong value: the emergency contact gets the candidate's own number. Forms inside shadow DOM: 0 of 30.

**7. Resume upload accuracy?** 5 of 5 on readable control forms. On live pages, 25 of 47 confirmed; the other 22 could not be confirmed with the network cut.

**8. Candidate answer accuracy?** Saved answers were right, apart from that one field. AI-drafted open answers were right in 6 of 7 cases. Factual questions that slipped through to the AI were right in only 2 of 6.

**9. Does SMTP work with the existing `.env`?** The login works. MATRIX's email does not, because it reads `SMTP_URL` and `SMTP_FROM`, which are missing. With those supplied, Gmail accepted a full application. Arrival still needs your look in the inbox.

**10. Groq keys?** 5 configured, 5 healthy, 1 used. They appear to share 3 accounts, each with 100 requests a day.

**11. Gemini keys?** 4 configured, 4 healthy, 1 used. The third fallback model was too slow every time.

**12. Does key rotation work?** No. It does not exist. Rotating across accounts would also go around the provider's limits.

**13. Does provider failover work?** No. Only Gemini's switch between its own models works.

**14. What happens when every provider fails?** Applications continue: a fixed email template, and unanswered questions go to the candidate. The weak point is time, since a hanging Groq call takes 2 minutes to fail.

**15. AI cost and speed?** About $0.0003–0.0004 and 1.1 s per text call, by MATRIX's own price table. Screenshots take 6.1 s on average; their cost isn't recorded. The daily quota runs out long before cost matters.

**16. Top 10 weaknesses?**
1. The cloud browser can be sent to internal addresses.
2. AI invents facts that pass the checks.
3. Email openings accept links and false claims.
4. Email is off with the current settings.
5. 100 AI calls a day for all users, and no failover.
6. Important work is not committed, and nothing tests it automatically.
7. No confirmed application to a real employer.
8. Bounced emails look "Submitted".
9. Runs can get stuck for good.
10. Broken or cut-off AI answers count as success.

**17. What prevents production?** Items 1 to 8, plus no tested restore, no alerts and open privacy items. See [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md).

**18. What should be fixed before adding ATS vendors?** The P0 list, the emergency-contact bug, multi-step forms, shadow DOM, and a common adapter for vendors.

**19. What should V2 look like?** The same system with an ATS adapter layer, an AI gateway, a database-backed queue for all jobs, a safe browser proxy and an email service that reports bounces. No rewrite. See [V2-ARCHITECTURE.md](V2-ARCHITECTURE.md).

**20. Next 7 days?** Commit the work, turn email on, close the browser hole, tighten the AI checks, add CI.

**21. Next 30 days?** A second AI provider, bounce tracking, stuck-run recovery, privacy basics, then a pilot of 20–30 real applications. See [V2-ROADMAP.md](V2-ROADMAP.md).

**22. What can honestly be marketed today?**

| You can say | Don't say yet |
|---|---|
| "Finds openings on official career pages of companies in Gujarat" | "Applies to any job automatically" |
| "Fills application forms for you to check" | "Works with every ATS", "supports Workday" |
| "Nothing is sent without your approval" | "90% success rate" |
| "Early access" | "AI that never makes mistakes", "guaranteed delivery" |

## Unresolved

1. Did the two test emails arrive? Only you can check ([SMTP-AUDIT.md](SMTP-AUDIT.md)).
2. The live server was not inspected.
3. Real employer submission has no evidence either way.

## Recommended next phase

Spend one week on the P0 list, then run a supervised pilot. Do not add ATS vendors or features first.

## All files

| Topic | Files |
|---|---|
| Code | [Architecture](ARCHITECTURE-AUDIT.md), [Modules](REPOSITORY-MODULE-MAP.md), [Dependencies](DEPENDENCY-AUDIT.md), [Technical debt](TECHNICAL-DEBT.md) |
| Applications | [ATS](ATS-COMPATIBILITY-REPORT.md), [Vendors](ATS-VENDOR-MATRIX.csv), [Fields](FORM-FIELD-ACCURACY.csv), [Reliability](APPLICATION-RELIABILITY-REPORT.md) |
| Email | [SMTP](SMTP-AUDIT.md), [SMTP tests](SMTP-TEST-RESULTS.csv), [Workflow](EMAIL-WORKFLOW-AUDIT.md) |
| AI | [Providers](AI-PROVIDER-AUDIT.md), [Groq keys](GROQ-KEY-HEALTH.csv), [Gemini keys](GEMINI-KEY-HEALTH.csv), [Failover](LLM-FAILOVER-TESTS.csv), [Cost](LLM-COST-ANALYSIS.md), [Quality](AI-FEATURE-QUALITY.md), [Evaluation](AI-EVALUATION-RESULTS.csv) |
| System | [Database](DATABASE-AUDIT.md), [Backend](BACKEND-RELIABILITY.md), [UI](UI-UX-AUDIT.md), [Security](SECURITY-AUDIT.md), [Performance](PERFORMANCE-AUDIT.md), [Tests](TEST-EXECUTION-RESULTS.md) |
| Plan | [Readiness](PRODUCTION-READINESS.md), [V2](V2-ARCHITECTURE.md), [Roadmap](V2-ROADMAP.md), [Backlog](V2-PRIORITY-BACKLOG.md), [Known issues](KNOWN-ISSUES.csv) |
