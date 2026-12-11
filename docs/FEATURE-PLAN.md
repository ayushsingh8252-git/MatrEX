# Feature plan: required items and the features users need most

What gets built next, in what order, where each piece goes, which safety
checks it carries, and how it appears in the app without making the app
feel crowded. Same working rule as the other plans: each phase is pushed to
`main` when its checks pass, and its results are written back here.

Scope: the required list (#1, #2, #4–#9, #19/29, #21, #24/27, #26, #35, #36,
#38, #40, #20, #7, #13/14/16) and the user-facing priorities (tiers 1–2).
Tier 3 (interview practice, company brief, career agent) is sketched at the
end and isn't scheduled yet.

Starting point (2026-12-10): about 48% of the required list is done. The core
loop (discover → match → apply with approval → track) works. Resume
tailoring, salary in matching, preference learning and the memory layer
are the largest gaps.

---

## 1. Rules every phase follows

### Product rules: new features, same app

1. **No new sidebar items.** The sidebar keeps its seven entries (Overview,
   Discover Jobs, Companies, My Applications, Resume, AI Assistant,
   Settings). Each new feature lives inside the page where you'd look for
   it:

   | Feature | Lives in | Appears as |
   |---|---|---|
   | Resume tailoring | Job detail → Apply; application pack | "Tailored resume" toggle with a before/after view |
   | ATS resume check | Resume page | One card: score + up to 5 fixes |
   | Cover letter | Application pack | One collapsible section |
   | Salary in matching | Match ring breakdown | One more line under "Why this match" |
   | Preference learning | Job card "Hide" menu; match breakdown | Reason chips; "Because you hid 3 sales roles" |
   | Follow-ups | My Applications | A "Follow up" chip on due rows |
   | Next step | Overview | **One** card at the top (never a list) |
   | Insights (skill gap, salary, trends) | Overview, Resume, Job detail | Collapsed card on Overview; one line where relevant |
   | Memory | Settings | "What MATRIX remembers" card |
   | Saved chats | AI Assistant | A history drawer, closed by default |

2. **Show a feature only when it has something useful to show.** No empty
   states for new features. Examples: the skill-gap line appears only with
   ≥5 matches, a salary range only with ≥5 listings behind it, a
   follow-up chip only when one is due.
3. **Highlight what's new, then step back.** One shared `NewBadge`
   component (a small dot + "New" label) and one optional `Spotlight`
   tooltip, shown once. A badge goes away after the user has used the
   feature, or 14 days after its release, whichever comes first. Topbar gets
   a single "What's new" popover listing the last few releases. No modals,
   banners or tours.
4. **Landing page:** keep the five agents in [AgentsRoadmap.tsx](../src/components/landing/AgentsRoadmap.tsx);
   add a `status: "live" | "beta" | "soon"` field to [agents.ts](../src/data/agents.ts) and show
   it as a chip on each keycap, so "On the roadmap" turns into "Live"
   agent by agent as each phase ships. No new landing sections.

### Safety rules: every AI or memory feature follows all of them

| Rule | How (existing code to reuse) |
|---|---|
| **Consent first** | AI features check `user_settings.ai_drafts`. Phase 0 adds `learn_from_activity` and `keep_resume_text`, both **off by default**. |
| **Facts only, checked** | Move `answer_drafts::acceptable` into a shared `factcheck.rs`: no numbers, skills, employers, links or emails that aren't in the candidate's facts. AI output that fails the check is discarded and the template is used. |
| **Approval before anything leaves** | Nothing is sent or submitted without the existing approve step. Follow-up emails and tailored resumes go through the same gate. |
| **AI-written content is labelled** | Every AI text is named "written by AI" in the approval view, as answer drafts already are. |
| **Daily limits** | `audit::count_today` + a const per action, like `DAILY_RUNS` / `DAILY_MESSAGES`. |
| **Audit** | Every AI call, send and memory write is recorded with `audit::record`; users see it in [AuditCard](../src/components/settings/AuditCard.tsx). |
| **Export, delete, retention** | Every new table is added to `account::export`, removed by account deletion (`ON DELETE CASCADE`), and given a retention period in [DPDP-REVIEW.md](DPDP-REVIEW.md). |
| **Minimum data to AI** | Contact details (name, email, phone, address) are stripped before any text goes to Groq/Claude/Gemini. |
| **Explain every score** | Any change to a score adds a line to `MatchBreakdown` reasons. No silent re-ranking. |

---

## 2. Phases

Sizes: **S** ≈ 1–2 days, **M** ≈ 3–5 days, **L** ≈ 1–2 weeks (one developer).

### Phase 0: foundations (M)
Shared pieces the later phases build on.

**Backend**
- Migration `0017_foundations.sql`:
  - `user_settings`: `learn_from_activity boolean DEFAULT false`, `keep_resume_text boolean DEFAULT false`.
  - `user_facts (id, user_id, kind, key, value jsonb, source, confidence real, valid_from, valid_to, created_at)`, where
    `kind` ∈ `stated | learned | goal`, and `source` ∈ `profile | hide_reason | behaviour | chat | agent`.
    Index on `(user_id, kind) WHERE valid_to IS NULL`. (#36, #38, base for #35)
  - `feature_seen (user_id, feature, seen_at)` for the New badges.
- `server/src/factcheck.rs`: shared check, moved out of `answer_drafts.rs` (keep its tests).
- `server/src/memory.rs`: `facts(db, user)`, `remember(...)`, `forget(...)`. Remembering a new value closes the old one (`valid_to = now()`), so history is kept. Everything checks `learn_from_activity`.
- Routes: `GET /me/memory`, `DELETE /me/memory/{id}`, `POST /me/memory/pause`, `GET/POST /me/features/seen`.
- Export and delete include `user_facts` and `feature_seen`.

**Frontend**
- `src/components/ui/NewBadge.tsx`, `Spotlight.tsx`, and a `useFeatureSeen()` hook.
- Settings → new `MemoryCard.tsx`: "What MATRIX remembers". Lists facts grouped as *You told us* / *Learned from your activity*, each with a delete button; a pause toggle; "Forget everything learned".
- Topbar "What's new" popover.

**Done when:** a user can turn learning on, see a remembered fact, delete it, and find it in export; `cargo test` passes.

---

### Phase 1: resume tailoring and ATS check (L), #6, #7
The biggest gap, and already promised on the landing page.

**1a. Keep a structured resume (with consent)**
- Today [resume_parse.rs](../server/src/resume_parse.rs) keeps only skill names. With `keep_resume_text` on, also store:
  `resume_documents (user_id PK, resume_id, sections jsonb, parsed_at)`, where
  `sections` = `{ summary, experience: [{ id, title, company, from, to, bullets: [{ id, text }] }], projects, education, skills }`.
- Structure with rules first (headings, dates, bullet characters); the AI only fills gaps, and only with consent and contact details stripped.
- Resume page: the user reviews and edits the parsed sections (a list view, not a full editor). This is the **source of truth** for tailoring.
- Deleting or replacing the resume deletes the document. Retention: same as the resume file.

**1b. Tailor per job**
- `server/src/tailor.rs`: input = sections + job (skills, title, summary). Output = **selected and reordered** bullets plus lightly rephrased text, each pointing back to its source bullet `id`.
- Safety:
  - Every output bullet must have a source `id`.
  - `factcheck` against *that* bullet: no new numbers, skills, employers or dates.
  - Skills section = resume skills ∩ (job skills + similar), never a skill the user doesn't have.
  - Limit: `DAILY_TAILOR = 20`.
- Storage: `tailored_resumes (application_id PK, content jsonb, created_at)`.
- Render: HTML template → PDF in the cloud worker (Playwright `page.pdf()`); stored like the uploaded resume.
- Agent: the approval step shows "Resume: Original | Tailored (AI)" with a diff view; the chosen file is the one attached and uploaded ([agent.rs](../server/src/routes/agent.rs), [worker/forms.mjs](../worker/forms.mjs), extension `/ext/resume`).

**1c. ATS resume check (rules only, no AI)**
- `server/src/resume_check.rs`: our own parser failed (an ATS likely will too); missing sections; no contact line; tables or images in the DOCX; over 2 pages; dates not parseable; top missing keywords against the user's best 20 matches (from `missing_skills`).
- Resume page: one card with a score and the top 5 fixes. Job detail: one line, "Your resume is missing 3 of this job's keywords".

**UI:** New badge on the Apply panel's "Tailored resume" toggle and on the Resume check card. Landing: `resume` agent → `beta`.

**Done when:** a test in `tailor.rs` shows no invented fact survives (feed it an AI reply that adds a skill or number → rejected); tailored PDF attached in `browser-e2e`; resume check covers 5 fixture resumes.

---

### Phase 2: salary in matching and preference learning (M), #2, #24/27

**2a. Salary**
- [matching.rs](../server/src/matching.rs) + [src/lib/matching.ts](../src/lib/matching.ts) (they must stay in sync):
  - Use a **multiplier**, like the existing location and seniority checks, so the 0–98 scale stays the same.
  - Job max < 80% of expected → ×0.75; job max < 60% → ×0.55; salary unknown → no change.
  - Reason line: "Pays up to 6 LPA; you expect 9".
- Gold set: add salary to the 8 sample candidates; `match_quality` must not drop below the current floor.

**2b. Learn from what users do (only with `learn_from_activity` on)**
- `job_impressions (user_id, job_id, surface, shown_at, opened_at)`, written in batches from Jobs, Dashboard and alerts; retention 90 days.
- **Ignored** = shown 3+ times over 14 days, never opened, saved or applied to.
- **Hide reasons:** the Hide action on [JobCard](../src/components/jobs/JobCard.tsx) gets optional chips: *Not my role · Location · Salary · Company · Too senior/junior*. Store them on `hidden_jobs.reason`.
- A nightly job turns these into `user_facts` (`kind=learned`): e.g. `avoid_role: sales`, `prefers_mode: remote`, `avoid_company: X`, `min_salary: 8`.
- Score: learned facts adjust it by **at most ±10 points** in total, always with a reason ("You've hidden 4 sales roles"). Facts the user stated always beat learned ones.
- Match breakdown gets "Not right? Tell us why" → the same chips.

**UI:** New badge on the hide-reason chips for 14 days. No new screen.

**Done when:** `match_quality` ≥ floor; a test shows learned facts never move a score more than 10; deleting a fact in Settings changes scores on the next load.

---

### Phase 3: cover letter (S–M), #8
- Extend `email_draft` / `AI_SYSTEM` in [agent.rs](../server/src/routes/agent.rs) into `cover_letter.rs`: opening + 2 short paragraphs on matched skills and experience (from resume sections when available) + closing.
- Same `factcheck`; template fallback without AI; labelled "written by AI".
- Used three ways: as the body of email applications; pasted into a form's cover-letter field (add the label to [extension/fill.js](../extension/fill.js) and [worker/forms.mjs](../worker/forms.mjs)); downloadable as PDF from the pack.
- [ApplicationPackPanel](../src/components/applications/ApplicationPackPanel.tsx): one collapsible "Cover letter" section, editable before approval.
- Limit: shares `DAILY_TAILOR`.

**Done when:** fill fixtures include a cover-letter field; factcheck test passes.

---

### Phase 4: follow-ups and tracker (M), #19/29, #9
One follow-up system for web, Telegram and email.

- `followups (id, application_id, due_at, channel, status, draft, sent_at)`, where `status` ∈ `due | drafted | sent | skipped`.
  Created when an application is marked applied: day 7 and day 14. Cancelled when the status changes to Interview, Rejected or Offer.
- [telegram/agent_feed.rs](../server/src/telegram/agent_feed.rs) `followup_loop` reads this table instead of `telegram_followups`, so web and Telegram stay in sync.
- **Email follow-up:** an AI draft (factchecked), sent through [mailer.rs](../server/src/mailer.rs) **only** to the address the application went to, **only** after approval, at most 2 per application, at least 7 days apart. Page-channel jobs get a "copy message" option, nothing automatic.
- Tracker: `applications.interview_at` + note; interview status asks for the date; a reminder the day before (web + Telegram).
- My Applications: a "Follow up" chip on due rows → a drawer with the draft. Overview: the due follow-up becomes the **Next step** card.

**Done when:** `telegram-e2e` passes on the new table; a test proves a follow-up can't go to any address other than the original.

---

### Phase 5: memory layer and history recall (M), #21, #26, #35, #36, #38, #40

- **Career goals (#21):** Resume page gets a small "Goals" block: target role, target salary, timeline, open to relocating. Stored as `user_facts kind=goal`, and used by matching (target role counts as a preferred role) and the assistant.
- **Profile history (#35):** a trigger copies the old `candidate_profiles` row to `profile_history` on update; retention 2 years or until the account is deleted.
- **Consolidation (#36):** the nightly job from 2b also learns from applications (roles and companies applied to, outcomes) and from the answer bank.
- **Shared memory (#38):** the agent, assistant, Telegram and worker all read `memory::facts()`. The apply agent records what it asked and learned (`source=agent`), so the assistant knows "you told the agent your notice period is 30 days".
- **History recall (#26):** in [assistant.rs](../server/src/routes/assistant.rs), give it the full event timeline, and what was submitted (email text, answers, which resume) from `agent_steps`. When the question names a company or role, look up older applications beyond the last 20.
- **Governance (#40):** the MemoryCard shows goals, history and learned facts; [DPDP-REVIEW.md](DPDP-REVIEW.md) is updated with each new table, its purpose and its retention; export covers them all.

**Done when:** the assistant answers "what did I send to X?" correctly in `ai-live-e2e`; every new table appears in export and is gone after deletion (`api-smoke`).

---

### Phase 6: insights: skill gap, salary, trends (M), #13, #14, #16

- `market_stats` is computed nightly from open and recently closed jobs, per (role kind, city): job count, salary p25/median/p75, top skills, change over 30 days.
- **Only show a figure with at least 5 listings behind it**, and always say how many ("from 23 listings"). No estimates without data.
- Placement:
  - Overview: one collapsed "Insights" card ("3 skills would unlock 14 more matches").
  - Resume page: the skill-gap list, with each skill linked to the jobs it would unlock.
  - Job detail: one salary line ("Typical for this role in Ahmedabad: 6–9 LPA").
- Learning paths: link to one free official resource per skill (a hand-curated map in `skills.rs`); no AI-generated course lists.

**Done when:** a unit test shows the minimum-sample rule hides small samples; numbers match a hand calculation on the seed data.

---

### Phase 7: copilot with saved chats (S–M), #20
- `assistant_messages (id, user_id, role, text, created_at)`, **opt-in** ("Keep my chat history"), retention 90 days, delete per chat or all.
- The assistant's context: user facts + insights + the last few saved turns. "Next step" suggestions (apply / follow up / fix resume / learn skill) appear as action chips that open the matching page, and are never carried out by the assistant.
- AI Assistant page: a history drawer, closed by default.

**Done when:** with history off, nothing is stored (test); with it on, deleting a chat removes it from export.

---

### Ongoing, alongside all phases: core loop (#1, #4, #5)
Tracked in [SUBMIT-RATE-PLAN.md](SUBMIT-RATE-PLAN.md) and [IMPROVEMENT-PLAN.md](IMPROVEMENT-PLAN.md):
new source adapters in [crawler/sources.rs](../server/src/crawler/sources.rs), Workday forms, cities beyond
Gujarat, a filler fix for every gap in the form fixtures.

---

## 3. Order and timeline

| Order | Phase | Size | Needs | User sees |
|---|---|---|---|---|
| 1 | 0 Foundations | M | none | Memory card, New badges |
| 2 | 1 Resume tailoring + ATS check | L | 0 | Tailored resume at apply; resume score |
| 3 | 2 Salary + preference learning | M | 0 | Better matches; hide reasons |
| 4 | 3 Cover letter | S–M | 1 (sections) | Cover letter in pack |
| 5 | 4 Follow-ups + tracker | M | 0 | Follow-up chip; Next step card |
| 6 | 5 Memory + recall | M | 0, 2 | Goals; assistant knows your history |
| 7 | 6 Insights | M | 2 | Skill gap, salary, trends |
| 8 | 7 Copilot chats | S–M | 5, 6 | Saved chats, next-step chips |

About 8–10 weeks for one developer. Phases 2 and 4 don't depend on 1 and can
run in parallel with it.

**Release cadence for "new" highlights:** one phase per release, at most
two New badges live at once, so the app never looks covered in badges.

## 4. How we measure

| What | Target | How |
|---|---|---|
| Required list done | 48% → 90% | This file, updated per phase |
| Match quality | ≥ current floor, then +5 points from preference learning | `cargo test match_quality` |
| Invented facts in AI text | 0 | factcheck tests + spot check of 50 tailored resumes / letters |
| Tailored resume used | > 40% of approved runs | `agent_runs` + metrics |
| Follow-ups sent | > 30% of due follow-ups | `followups` + metrics |
| Hide with a reason | > 30% of hides | `hidden_jobs.reason` |
| Memory opt-in | track; no target | `user_settings` |

## 5. Later (tier 3, not scheduled)
- **Interview practice (text)**: questions from the job + the user's resume, feedback on each answer; interview memory (#28) builds on it. Voice comes later, if at all.
- **Company and role brief**: from the company's own careers page and our job history (hiring activity over time).
- **Career agent**: weekly "next best action" from goals, insights and history.

## Progress

| Phase | Commit | Result |
|---|---|---|
| 0 | see git log | `user_facts`, two new consents (off by default), memory routes, shared `factcheck`, New badges + What's new, Memory card. Server tests 85/85, API smoke 101/101, feature smoke 14/14. |
| 1 | see git log | Structured resume (consent, no contact lines), rule-based tailoring + optional AI rephrasing checked line by line, ATS-friendly DOCX, chosen resume used by email send, cloud browser and extension; resume check (rules, nothing stored). Server tests 92/92, feature smoke 34/34, API smoke 101/101. PDF output deferred: DOCX is accepted by every ATS we target. |
| 2 | see git log | Salary as a multiplier (×0.75 / ×0.55, unknown pay neutral) in server and browser scores; hide reasons; job impressions (learning on only, 90-day retention); nightly + on-action relearning into `user_facts`; learned nudge capped at ±10 with visible reasons. Gold set 70.5% (floor 68%, unchanged; hide + learn 85.5%). Server tests 97/97, feature smoke 45/45, API smoke 101/101. |
| 3 | see git log | Cover letter per application: template from own facts (+ up to two tailored-resume lines), optional AI middle checked (numbers vs facts, skills vs candidate only), editable, DOCX; opens the application email; fills forms' cover-letter box via a new pack field and filler rule. Server tests 99/99, filler fixtures 0 failed (new cover-letter fixture), feature smoke 56/56, API smoke 101/101. |
| 4 | see git log | Follow-ups and interviews: follow-ups at 7 and 14 days after applying (max two, a week apart), draft from facts only, sent by email only to the address the application went to after approval (else copy), skip; Telegram "Any news?" now driven by the follow-up table; interview date and note on an application (moves it to Interview), Telegram reminder the day before; Overview "Next step" card; export. Server tests 100/100, feature smoke 75/75, API smoke 101/101. |
| 5 | see git log | Memory layer: career goals (Resume page, kind=goal; target role counts as a preferred role in matching); profile history by trigger (2-year retention, view and clear in Settings); nightly learning also from applications (roles applied to twice or more); agent answers saved to shared memory (source=agent); assistant gets goals, memory, and for named or recent applications the timeline and what was sent (email to/subject/opening, form answers, resume used; no contact details), and older applications the question names; DPDP review and export updated. Server tests 103/103, feature smoke 88/88, API smoke 101/101. ai-live-e2e not run (needs a live AI key). |
| 6 | see git log | Insights: market_stats computed daily (and on first use) from open and recently closed listings per (role kind, city): count, new in 30 days, pay p25/median/p75 and top skills, figures only with 5+ listings and always with the count. Skill gap = skills that would turn near-matches (45–69%) into strong matches (70%+), each with the jobs it unlocks and one hand-picked free official resource. Overview: collapsed Insights card; Resume page: skill-gap card (\"I have this\" adds it); job detail: one typical-pay line. Unit tests for the minimum-sample rule and hand-calculated percentiles; on seed data, QA roles = 4.5 / 10.5 / 15 LPA from 5 listings, matching Postgres percentile_cont. Server tests 107/107, feature smoke 103/103, API smoke 101/101. |
| 7 | see git log | Copilot: saved chats opt-in ("Keep my chat history", off by default; turning it off deletes them), 90-day retention, delete one or all, in the export; chat history panel on the Assistant page, closed by default; next-step chips (interview, follow-up, approvals, resume, skills) worked out from the candidate's data and only open pages; assistant context gains market insights. New scripts/mock-groq.mjs lets tests run the real chat path. Server tests 107/107, feature smoke 119/119 (with the mock), API smoke 101/101. |
