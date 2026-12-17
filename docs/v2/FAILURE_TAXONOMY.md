# Failure taxonomy

One code per outcome, recorded on every execution. A code says what happened, not what we hope happened: `SUBMISSION_UNVERIFIED` is a distinct outcome, never a success.

## Codes

| Code | Meaning | Retry? | Candidate needed? | Today's source |
|---|---|---|---|---|
| ATS_NOT_SUPPORTED | No adapter can handle this form | No | Apply manually | readiness `no_form` |
| LOGIN_REQUIRED | The form needs the candidate's own account | No | Sign in, or email route | stop `auth_required` |
| CAPTCHA_REQUIRED | A robot check only a person may pass | No | Live view hand-over | readiness `user_action` |
| FORM_NOT_REACHED | Apply page opened, form never found | Once | If it persists | readiness `failed` / `no_form` |
| FIELD_NOT_DETECTED | A required field the filler could not see (shadow DOM, canvas) | No | Yes | `requiredLeft` |
| FIELD_MAPPING_AMBIGUOUS | A label could mean more than one fact | No | Yes | `unmatched` |
| ANSWER_NOT_AVAILABLE | The candidate has no saved answer | No | Yes | stop `required` |
| AI_ANSWER_UNVERIFIED | An AI draft failed the grounded fact check | No | Yes | `factcheck::unsupported_claim` reason |
| RESUME_UPLOAD_FAILED | The form did not accept the file | Once | If it persists | readiness upload checks |
| MULTI_STEP_FAILED | A later step could not be reached or filled | Once | If it persists | not yet emitted (MX-21) |
| SHADOW_DOM_UNSUPPORTED | Fields inside shadow roots | No | Yes | not yet emitted (MX-20) |
| VALIDATION_ERROR | The form's own validation rejected a value | No | Yes | readiness `errors` |
| SESSION_EXPIRED | The employer session timed out mid-fill | Restart the fill | No | not yet emitted |
| NETWORK_ERROR | The page or an API did not load | With backoff | No | worker `blocked` reason text |
| BROWSER_CRASH | Chromium died | Restart the fill (never after Submit) | No | worker restart, lost-lease cleanup |
| SUBMIT_FAILED | Submit was pressed and the page refused it | No | Yes | worker `rejected` |
| SUBMISSION_UNVERIFIED | Sent, no reliable evidence of receipt | **Never automatically** | Confirms receipt | `submissions.status = submitted_unverified` |
| SUBMISSION_CONFIRMED | Employer page or reply confirms it | — | — | `submitted_verified`, with evidence |
| EMAIL_BOUNCED | The employer's mail server returned it | After the candidate fixes the address | Yes | `submissions.status = bounced` (new) |

## Rules

1. **Nothing is retried after Submit was pressed or an email left** without first reading the submission record. An attempt in `submitting` or `submitted_unverified` blocks a second one (unique index `submissions_one_live`).
2. Each failure records: execution (run) ID, ATS, employer, last successful step, code, diagnostic text, a screenshot or safe evidence, retry count, recovery action, and whether the candidate is needed.
3. Never logged: passwords, tokens, session cookies, full resume text, message bodies. Delivery webhooks keep the reason, never the content.

## Status

Today the run carries a stop code and its steps carry free text. Mapping those onto these codes, and storing them in one `execution_failures` table with the fields in rule 2, is Phase 8 of IMPLEMENTATION_PLAN.md and is **not implemented yet**. The email codes (`EMAIL_BOUNCED`) and the orphaned-run code (`orphaned`) were added in this work.
