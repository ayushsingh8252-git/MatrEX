# DPDP review: the application agent

A product and engineering review of how MATRIX handles candidates' personal
data under India's Digital Personal Data Protection Act, 2023 and the DPDP
Rules, 2025. It covers what the code does today and what is still open. It is
not legal advice: have counsel confirm the open items, the deadlines and the
wording of the privacy notice before launch.

**Timing.** The Rules were notified in November 2025 and phase in most
obligations over about 18 months. Confirm the exact dates for each obligation
with counsel. Everything below is planned as if it applies now.

## Roles

- **MATRIX is the Data Fiduciary** for candidates' data: it decides why and
  how the data is processed.
- **Data Processors** act for MATRIX:
  - the hosting provider (database and file storage);
  - Groq, for AI text help (email openings, form-label matching, the Ask
    MATRIX assistant), only when
    the candidate opts in (Anthropic instead, if a deployment uses the Claude
    API);
  - Google (Gemini API), for reading the cloud browser's screenshots, only
    when the candidate opts in;
  - Langfuse, for monitoring the AI calls (cost, speed, failures), when a
    deployment sets its keys;
  - MATRIX's own cloud browser worker.
- **Google sign-in** (optional) is a sign-in method the candidate picks.
  MATRIX sends Google nothing about the candidate. Google tells MATRIX the
  account id, name and verified email, with the candidate's consent on
  Google's own screen.
- **Telegram** carries messages the candidate chose to receive there. Treat it
  as a channel the candidate picked, and name it in the notice.
- **Employers** receive an application only when the candidate approves that
  specific application. Each employer is then its own fiduciary for what it
  receives.

## What we hold, why, and for how long

| Data | Purpose | Shared with | Kept |
|---|---|---|---|
| Email, password hash, sessions | Sign-in | No one | Until the account is deleted; sessions 30 days |
| Google account id (`sub`), name and email from Google, when the candidate signs in with Google | Sign-in; the name starts the profile | No one | Until the account is deleted. Linking a Google account removes that account's password |
| Counts on the public pages: number of accounts, career pages, open jobs, applications sent | Showing real numbers on the landing and login pages | Public (counts only, never who) | Computed on request, cached for a minute |
| Profile: name, phone, location, role, experience, current company, expected CTC, skills | Matching and applications | The employer, per approved application | Until deleted |
| Resume file and extracted skills | Matching and applications | The employer, per approved application (attached by the candidate or the cloud browser) | Until replaced or deleted |
| Answer bank: notice period, current CTC, work authorisation, relocation, links, custom answers | Filling applications | The employer, per approved application | Until deleted |
| Applications, agent runs, drafts | Tracking; the live agent screen | No one | Until deleted |
| Cloud browser screenshots (they show the filled form) | Proof of what was filled and submitted | No one; Telegram if the run came from there | **30 days after the run ends** (hourly job) |
| Live view frames during an "I'm not a robot" check, and the candidate's clicks on them | Letting the candidate tick the check themselves | No one (shown only to the signed-in candidate who owns the run) | Kept in memory only, never written to disk; dropped when the check or the run ends |
| AI prompts: name, role, experience, location, skills, job description; form labels; contact-stripped resume sections during upload for profile extraction; resume lines without contact details or links when the candidate asks AI to reword or review them | AI help and profile completion | Groq (or Anthropic, per deployment), **only with opt-in** | Resume text is processed in memory by MATRIX and not stored as extraction output; see the provider's API retention terms |
| Assistant chats: the candidate's messages, first name, role, experience, locations, skills, missing profile details, goals and what MATRIX remembers, their applications with what was sent (no contact details), market insights, open jobs (no phone, email or resume file) | Ask MATRIX | Groq, **only with opt-in** | Not stored on the server unless the candidate turns on "Keep my chat history" (off by default): then kept **90 days** after the last message (daily job), deletable per chat or all, in the data download, and all deleted when the setting is turned off. Otherwise kept in the browser tab until it is closed. The audit log records that a message was sent, not its text |
| Cloud browser screenshots and page text sent for reading (the filled form shows the candidate's answers and contact details) | Finding the form, checking it before approval, reading the result | Google (Gemini API), **only with opt-in** | Not stored by MATRIX beyond the screenshot itself; see Google's Gemini API terms (paid tier: not used for training) |
| AI call records: feature, model, token counts, cost, timing, text lengths, outcome, the id of the agent run, application or chat, and a keyed hash instead of the user id. No prompts, replies, screenshots or contact details | Watching the cost and quality of AI help | Langfuse, only for calls the candidate opted in to | Not stored by MATRIX; until deleted in Langfuse (set a retention period there) |
| Telegram chat id and username; phone if shared at Telegram sign-up | Alerts and the apply loop | Telegram | Until disconnected or deleted |
| Extension connection code (SHA-256 only) | Signing in the extension | No one | Until replaced or disconnected |
| What MATRIX remembers (`user_facts`): goals the candidate set, answers they gave the agent, and preferences learned from activity (learned ones only with "Learn from what I do" on) | Better matches; the assistant and agent know the same facts | No one; Groq as part of an assistant message, **only with opt-in** | Until the candidate deletes the item or the account; replaced values kept with their dates, visible and deletable |
| Profile history (`profile_history`): the profile as it was before each change | Showing what changed when | No one | **Two years** (daily job), or until cleared in Settings or the account is deleted |
| Job impressions (`job_impressions`): which listings were shown or opened, per day | Learning from skipped jobs (only with learning on) | No one | **90 days** (daily job) |
| Tailored resumes, resume text (only with "Keep my resume text" on), cover letters | Applications | The employer, per approved application | Until removed or the account is deleted |
| Follow-ups (`followups`) and interview dates | Reminders; follow-up emails the candidate approves | The employer, only a follow-up the candidate sends | Until the application or account is deleted |
| Company contacts (`company_contacts`): HR/careers/general emails and phone numbers, the company's LinkedIn page, and founders', leaders' or HR staff's work email or LinkedIn link **only where the company's own website lists them with their role**; with the page it came from, the words around it, and when it was last seen there. Never guessed, never from LinkedIn or other sites, no personal numbers without an HR label. | Helping candidates reach the right person about a real opening | Signed-in candidates, one company at a time; capped at 25 "contacted" marks per candidate per day | While the company's site still shows it: re-checked weekly, retired after two checks without it, hidden after 30 days unseen. Anyone can have theirs removed at /remove-contact (hidden at once, never collected again) |
| Candidates' outreach marks and contact reports | Not contacting twice; hiding wrong or bounced contacts | No one | Until the account is deleted; in the data download |
| Audit log | Record of what was sent where; limits | No one | Kept. On deletion the user id and details are removed, leaving "what happened when" |

## Consent and notice (sections 5 and 6)

What the code does now:
- **AI writing help is opt-in** (Settings → Approvals → AI writing help). It
  is off by default. The switch says what goes to Groq, what doesn't
  (phone number, email address, resume file), and that it can be turned off.
  When enabled, uploading a resume sends its contact-stripped sections to the
  selected text AI provider for profile extraction. Suggestions below 80%
  confidence or without matching resume evidence are ignored. With AI Help off,
  MATRIX uses local skill and phone extraction only.
  Giving and withdrawing consent are both audit-logged. With it off, nothing
  is sent to any AI provider: drafts use the template, the extension doesn't
  match labels with AI, and the cloud browser doesn't send screenshots to
  Gemini. The switch also says that Gemini sees the filled form's screenshot,
  contact details included.
- **Approval for each application.** Nothing reaches an employer unless the
  candidate approves that application. When the cloud browser submits, the
  candidate has first approved a screenshot of that filled form, and the
  browser submits once.
- **Separate actions for Telegram and the extension.** Each needs a deliberate
  connect step and can be disconnected at any time.

Open:
- [ ] **Privacy notice** shown at sign-up, on the web and in Telegram, and kept
  on a public page. It must list:
  - the data items and purposes in the table above;
  - the processors, and that AI processing happens in the US;
  - the candidate's rights, how to exercise them, and how to withdraw consent;
  - the grievance contact, and the right to complain to the Data Protection
    Board.

  It must be clear and plain, and available in English and, on request, in
  Eighth Schedule languages.
- [ ] **Consent record at sign-up**: store which notice version was shown and
  when it was accepted.

## Candidates' rights (sections 11–14)

| Right | Status |
|---|---|
| Access: a summary of the data and processing | ✅ Data download (Settings) includes the profile, answers, applications, agent runs, memory (goals, stated and learned facts), profile history, resume text, tailored resumes, cover letters, follow-ups, Telegram and extension status, and the full audit log. The "What MATRIX did for you" card shows the recent log. |
| Correction and completion | ✅ Profile, answers and resume are editable |
| Erasure | ✅ Deleting the account removes the profile, resume file, screenshots, runs and links, and anonymises audit rows (web and Telegram `/delete`) |
| Withdraw consent | ✅ AI writing help switch; disconnect Telegram or the extension; stop a run at any point before Submit |
| Grievance redressal | [ ] Publish a contact (email and form), acknowledge complaints, and answer within the period the Rules set |
| Nominate someone | [ ] Add a nominee field, to act on death or incapacity |

## Children (section 9)

- [ ] MATRIX is for job seekers and doesn't knowingly serve anyone under 18.
  Add an "I am 18 or older" declaration at sign-up, on the web and in Telegram
  onboarding. Don't build anything that targets or profiles minors.

## Security safeguards (section 8(5))

In place:
- Argon2 password hashes.
- Session, extension and worker tokens stored only as SHA-256.
- HttpOnly, SameSite=Lax cookies.
- Uploads stored outside the web root under random keys.
- Failed logins rate-limited.
- The cloud browser runs on its own network with no route to the database. It
  refuses private and internal addresses, never signs in, and stops at
  captchas.
- The extension only reads the open tab when clicked (`activeTab`), and asks
  for access to the MATRIX address only.

Open:
- [ ] Encryption at rest for the database and upload storage (hosting setting),
  and TLS everywhere outside localhost.
- [ ] Access logging for production systems, kept for at least a year as the
  Rules expect. Confirm the period with counsel.
- [ ] Rotation of `WORKER_TOKEN`, `ADMIN_TOKEN` and the Groq and Gemini keys. Store
  them in a secret manager, not `.env`, in production.
- [ ] Backups with the same protections, and a tested restore.
- [ ] DNS rebinding: the worker checks each request's host against private
  ranges, but Chromium resolves names separately. Before scaling, block
  private ranges with an egress firewall too.

## Breach notification (section 8(6))

- [ ] Write a runbook:
  1. Detect and contain the breach.
  2. Notify the Data Protection Board and each affected candidate without
     delay, in the form the Rules set. The Rules expect a detailed report to
     the Board within 72 hours; confirm with counsel.
  3. Tell candidates what happened, the likely impact, what MATRIX did, and
     what they should do.
- [ ] Name an owner, and keep contact templates ready.

## Retention and erasure (section 8(7))

- ✅ Screenshots: deleted 30 days after the run ends.
- ✅ Account deletion: immediate, as above.
- [ ] Inactive accounts: decide a policy, for example erasure after 3 years
  without sign-in, with notice first. Under the Rules this is required only
  for certain large platforms, but it is good practice.

## Cross-border transfer (section 16)

AI help sends the opted-in facts to Groq and screenshots to Google, which
process them outside India (mainly the US). Transfers are allowed unless the Government restricts the destination
country.
- [ ] Name this in the notice.
- [ ] Have data processing agreements with Groq and Google, and with Langfuse
  if tracing is on. Name Langfuse in the notice too.
- [ ] Keep `LANGFUSE_CAPTURE_CONTENT` off in production until the notice and
  the AI help switch say that prompts and replies also go to Langfuse. Masking
  removes emails, phone numbers, links and `Name:` lines, but not names,
  employers or other personal facts inside sentences.
- [ ] Account deletion doesn't reach Langfuse: its records hold only the keyed
  hash, but delete that user's traces there too, or set a short retention.
- [ ] Use a paid Gemini API tier in production: on the free tier Google may
  use inputs to improve its products, which the consent doesn't cover.
- [ ] Confirm both providers' API data retention terms, and decide whether to
  ask for zero data retention.

## Limits that protect candidates and employers

These limits come from the "Honesty and safety" requirements (R4) and keep
candidates' applications welcome:
- 20 agent runs a day per candidate.
- 3 applications to one company in 30 days.
- 10 cloud-browser form fills a day.
- 30 AI form-label matches a day.

Each time a limit holds something back, it is audit-logged and counted in
`GET /api/admin/metrics`.
