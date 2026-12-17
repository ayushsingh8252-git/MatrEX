# ATS test results

Latest local offline run: `node scripts/ats-regression.mjs`, 18 December 2026.

| Vendor / group | Fixture checks | Known fields | Upload feedback | Multi-step |
|---|---:|---:|---:|---:|
| Keka | 4 tenant variants plus refusal and consent cases | exercised | accepted / refusal exercised | not tested live |
| Custom employer forms | several representative pages, including Keka-style forms | exercised | accepted and refusal cases | some assisted |
| Workable | Civica form | exercised | exercised in shared suite | single page fixture |
| Lever | custom cards and saved answer handling | exercised | exercised | single page fixture |
| Greenhouse | mock hosted application | 7/7 | 1/1 | single page fixture |
| Ashby | mock hosted application | 5/5 | 1/1 | single page fixture |
| SmartRecruiters | mock web components | 7/7 | 1/1 | 1/2 steps in the full flow; safe handoff if step would save early |
| Workday, iCIMS | recognition and assisted-flow checks | no automated typing | not qualified | candidate-assisted |

The run passed 168 checks with zero failures. Counts above are fixture results, not live employer performance estimates. The suite does not test real submissions. Live ATS levels remain those in `ATS_SUPPORT_MATRIX.md`; no vendor has independently confirmed real-submission evidence.
