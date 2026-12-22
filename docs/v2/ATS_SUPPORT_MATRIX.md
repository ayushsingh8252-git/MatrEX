# ATS support matrix

> Superseded for current status by `docs/release/FINAL-ATS-COMPATIBILITY.md` (23 December 2026), which adds the final pass's live probes. Kept for its level definitions and history.

Levels are earned with evidence, never by recognising a URL. Source: the December 2026 audit's live dry runs (network cut, nothing sent; `docs/audit/2026-12-matrix-audit/ATS-VENDOR-MATRIX.csv`, `evidence/results/probe.jsonl`) and today's regression runs. No live pages were opened in this work.

## Levels

| Level | Meaning | Evidence required |
|---|---|---|
| 0 | Not detected | — |
| 1 | Detected | ATS recognised from the URL or page |
| 2 | Form accessible | The application form was reached on a live page |
| 3 | Form understood | Fields, labels and required flags were read on a live page |
| 4 | Fields filled and validated | Filled on a live page and the readiness check passed (or failed only on the candidate's own questions or a robot check) |
| 5 | Document upload verified | The form showed it accepted the resume (its own file name or confirmation), not just a file assigned to the input |
| 6 | Multi-step flow completed | Every step reached and filled, up to the final Submit |
| 7 | Real submission confirmed | A real application, approved by the candidate, confirmed by the employer's page or reply |

**Production-supported** additionally needs: passing regression tests, at least 5 distinct live forms, at least one independently confirmed real submission, no open critical issue, and documented unsupported cases. **No ATS meets this today.**

## By ATS

| ATS | Level | Live forms (audit) | Regression fixtures | What stops the next level | Unsupported cases |
|---|---|---|---|---|---|
| Keka | **4** | 17 pages, 5 tenants: `user_action` (robot check left) or `needs_answers` | `keka-style`, `keka-live`, 4 tenants in `ats-regression` | Upload shown as "given, not confirmed" (L5); no real submission (L7) | Image captcha needs the candidate; tenant-specific custom questions |
| Custom employer forms | **4** (per form) | 26 pages, 9 companies | 7 fixtures | Upload acceptance shown on some forms only; Seaflux: 1 of 4 forms kept Submit disabled | reCAPTCHA needs the candidate; forms behind sign-in |
| Workable | **3** | 4 pages, 1 company: all `needs_answers` | `workable-style`, Civica page | Every page had company questions the candidate must answer; not validated end to end | UK right-to-work and similar questions are the candidate's |
| Lever | **3** | 1 page: 11 of 43 fields filled | `lever-style` | One live form only; most fields are custom questions | Per-skill years questions |
| Workday | **1** | 2 pages: failed before a form | `workday-style` (fixture only) | Needs the candidate's own Workday account; not reached | Account creation, multi-step wizard in the cloud browser |
| iCIMS | **1** | none | none | Sign-in; no form seen | All |
| AIS Careers, Google Forms | **1** | 3 pages: sign-in | `auth-google` | Sign-in | All |
| Greenhouse | **1** | none | none | No live form opened | Unknown |
| SmartRecruiters | **1** | none | none | No live form opened | Unknown |
| Ashby | **1** | none | none | No live form opened | Unknown |
| Taleo, Jobvite, BambooHR, Darwinbox, Zoho Recruit, Freshteam, Recruitee, Breezy, JazzHR, SuccessFactors, Oracle, Pinpoint | **0** | none | none | No code | All |

## Email applications

Kept apart from form applications in every metric. 14 companies (58 jobs) take applications by email. Email sending works through a real mail server, and delivery is now tracked by Message-ID. **No emailed application has a confirmed arrival.**

## Counts

| | Value |
|---|---|
| ATS at level 7 | 0 |
| Confirmed real submissions | 0 |
| Live forms opened in this work | 0 (the audit's 53 pages remain the latest) |
