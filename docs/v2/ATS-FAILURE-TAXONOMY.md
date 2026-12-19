# ATS failure taxonomy

Each way an application can stop has a stop code (`agent_runs.stop_code`),
a state (`run_state::pipeline_state` on the server, `stopState` in the
worker), and an action for the candidate. Codes are plain words; anything
else is stored as `blocked`. Nothing in this table is retried by bypassing a
check: sign-ins, robot checks and uncertain outcomes go to the candidate.

| Stop code | State | Where it is decided | What happened | Retried by MATRIX? | Candidate's next step |
|---|---|---|---|---|---|
| `auth_required` | LOGIN_REQUIRED | `readiness.mjs` `authWall`, `forms.mjs` `findWall` | The page wants a sign-in or account (Google, LinkedIn, an ATS login) | No | Sign in yourself, then use the extension |
| `email_only` | LOGIN_REQUIRED | `forms.mjs` `applyEmail` | Apply writes an email instead of opening a form | No; the email channel is offered | Approve the email draft |
| `no_form` | FORM_NOT_FOUND | `main.mjs` | No application form on the page | No | Open the page; the extension can fill it |
| `assisted_ats` | CANDIDATE_ASSISTED | `adapters.mjs` (Workday, iCIMS) | A login-heavy ATS is left to the candidate | No | Apply yourself; the extension fills each step |
| `step_saves_data` | CANDIDATE_ASSISTED | `adapters.mjs` `advanceStep` | Next would send the answers to the employer before approval (the request was stopped) | No | Apply yourself, step by step, with the extension |
| `step_stuck` | VALIDATION_FAILED | `forms.mjs` `fillSteps` | Next didn't lead to a new step | No | Fill it yourself |
| `required` | ANSWER_REQUIRED | `readiness.mjs` `verdict` | Required questions with no saved answer | Yes, after the candidate answers | Answer them in MATRIX; they're kept for next time |
| `consent` | ANSWER_REQUIRED | `verdict` | A required consent the candidate hasn't given | Yes, after the answer | Allow it, or apply yourself |
| `consent_refused` | ANSWER_REQUIRED | `verdict` | The form can't be sent without a consent the candidate refused | No | Submit it yourself if you change your mind |
| `invalid_fields` | VALIDATION_FAILED | `verdict` (`formState`) | The page rejects a filled value | No | Fix it on the page |
| `page_errors` | VALIDATION_FAILED | `verdict` | The page shows new error messages | No | Check the page |
| `submit_missing` | VALIDATION_FAILED | `verdict` | No Submit button found | No | Submit it yourself |
| `submit_disabled` | VALIDATION_FAILED | `verdict` | Submit stays switched off | No | Complete what the form wants |
| `resume_refused` | UPLOAD_FAILED | `fill.js` `misfit` | The form refuses this file type or size | Uses the candidate's PDF if one exists | Upload a PDF |
| `resume_missing` | UPLOAD_FAILED | `verdict` | The form asks for a resume and it couldn't be attached | No | Attach it yourself |
| `upload_failed` | UPLOAD_FAILED | `verdict` (`watchUploads`) | The employer's server refused the upload | No | Try again on the page |
| `resume_unverified` | UPLOAD_FAILED | `verdict` (`resumeProof`) | The page doesn't show it has the resume | No | Check the page |
| `unchecked` | VALIDATION_FAILED | `routes/worker.rs` | A "filled" result without a passed readiness check | No | — (a worker bug; never reaches approval) |
| `changed` | VALIDATION_FAILED | `main.mjs` | At submit, the form isn't the one approved | No | Check and submit yourself |
| `captcha_timeout` | CAPTCHA_REQUIRED | `main.mjs` `humanCheck` | The robot check wasn't done in time | No | Do it on the page and submit yourself |
| `rejected` | SUBMISSION_FAILED | `judgeOutcome` | After Submit, the page said no | No | Read what the page said |
| `unconfirmed` | SUBMITTED_UNCONFIRMED | `judgeOutcome`, lost-lease cleanup | Submit was pressed; no confirmation seen | No (a second Submit could duplicate) | Check your inbox |
| `not_received` | SUBMITTED_UNCONFIRMED | candidate report | The candidate says nothing arrived | No | — |
| `browser_failed` | CANDIDATE_ASSISTED | `routes/worker.rs` | The browser failed three times before Submit; nothing was sent | Up to 3 attempts, before Submit only | Fill it yourself |
| (email) `bounced` | SUBMISSION_FAILED | `routes/email_events.rs` | The provider reported a hard bounce | No | Use another address |

Rules:

- **Before Submit**, a failed browser task may be retried (3 attempts, a
  lease of minutes). **After Submit was pressed**, nothing is retried. A lost
  browser becomes `submitted_unverified` in the same database statement that
  releases its lease.
- **Confirmation** needs the employer's evidence (section 4 of
  ATS-ADAPTER-ARCHITECTURE.md). SMTP acceptance and button clicks are never
  confirmation.
- **Failure reasons** are counted per ATS in `GET /api/admin/ats-analytics`
  (`failureReasons`) without being merged into a success rate.
- The worker's own state machine refuses illegal moves. If one happens, the
  run carries `stateError` in its metrics so it shows up in the analytics.
