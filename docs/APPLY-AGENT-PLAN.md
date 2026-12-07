# Application agent: requirements and phased plan

The loop MATRIX must deliver, end to end:

> Job alert (web or Telegram) → **Auto apply** → package prepared → missing
> answers collected → the candidate watches the agent work and approves →
> application sent through the company's own channel → status tracked →
> follow-ups.

## Requirements

### R1. Application package
Every application has a package built from the profile, resume and answer
bank, with the list of what is still missing. *(Done: `/me/answers`,
`/me/applications/{id}/pack`.)*

### R2. Live agent screen (web)
Clicking **Auto apply** on a job or application opens a live screen showing
what the agent is doing as it happens.

- One **agent run** per attempt, stored with an ordered list of **steps**.
- Steps stream to the browser live (Server-Sent Events) and can be replayed
  later from the application's page.
- Each step has a kind:
  - `think`: a plain-language explanation of what the agent decided and why,
    such as "This company takes applications by email, so I'll draft one."
    It is a narration written for the candidate, not raw model reasoning.
  - `act`: something the agent did, such as reading the job or filling a field.
  - `observe`: what it found, such as "Your notice period is missing".
  - `ask`: a question the agent needs answered. The candidate answers inline
    on the same screen and the run continues.
  - `draft`: generated text, such as an email or an answer. It streams in
    while being written and the candidate can edit it.
  - `approval`: the agent stops and waits. Nothing is sent until the
    candidate taps **Approve**. They can also choose Edit or Cancel.
  - `done` / `error`: the outcome, with evidence (where it was sent, a
    confirmation page or a screenshot).
- When the agent works in a browser (Phases F–G), the screen also shows the
  page it is working on, refreshed after every action.
- The candidate can cancel a run at any time.
- A run started from Telegram is followed in the chat as compact messages
  (R3), and the web screen can open any run, including Telegram ones.

### R3. Telegram apply loop
Alerts carry an **Apply** button. The bot asks for missing answers one at a
time, sends the draft for approval, records the result, and checks in for
status updates after submission.

### R4. Honesty and safety
- Nothing reaches an employer without the candidate's approval for that
  specific application. When MATRIX's browser submits a form, the candidate
  has approved a screenshot of that filled form first, and it submits once.
- The agent never invents experience, skills or answers. Facts come only from
  the profile, resume and answer bank; anything else is asked.
- The landing page claims only what is built.
- Daily limits per candidate, and a full audit trail of what was sent where.

## Phases

| Phase | Delivers | Live screen shows |
|---|---|---|
| A ✅ | Verify the package flow on a real database; ship pending work | – |
| B ✅ | More live jobs (Keka sources); companies' apply emails | – |
| C ✅ | Agent run engine + live screen + apply by email | Steps, asks, the email draft, approval |
| D ✅ | Telegram apply loop on the same runs | Same run, followed from Telegram |
| E ✅ | AI-drafted emails (Claude API), checked against the profile; template fallback | Drafts streaming in as they are written |
| F ✅ | Browser extension fills forms (Keka-style and generic labels, Claude for unknown labels) | Each field filled, reported by the extension |
| G ✅ | Cloud browser worker: one tap from Telegram or web; submits only after the filled form is approved | Live page screenshots after every action |
| H ✅ | Limits, audit, metrics, DPDP review ([DPDP-REVIEW.md](DPDP-REVIEW.md)); AI help is opt-in | The candidate's own audit trail in Settings |

Each phase ends with: smoke test passing against a real database
(`scripts/api-smoke.mjs`; `scripts/telegram-e2e.mjs` for the bot, against a
mock Bot API; `scripts/llm-e2e.mjs` for AI drafts, against a mock Claude API;
`scripts/extension-e2e.mjs` for the extension; `scripts/browser-e2e.mjs` for
the cloud browser, against a fixture careers site; `scripts/limits-e2e.mjs` for
limits, audit and retention), typecheck and Rust tests passing, then a push to
`main`.
