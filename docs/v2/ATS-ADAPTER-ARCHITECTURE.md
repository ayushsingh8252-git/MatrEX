# ATS adapter architecture

MATRIX fills employer application forms with one shared engine. An ATS
adapter doesn't fill forms itself. It describes what is different about one
vendor, and what MATRIX can honestly do there.

## 1. Components

| Piece | File | What it does |
|---|---|---|
| Adapter registry | `worker/adapters.mjs` | One record per vendor, plus `CUSTOM` (an employer's own form). Detection, capability card, limitations, multi-step permission, confirmation hints. |
| State machine | `worker/adapters.mjs` (`Pipeline`, `canMove`, `stopState`) | The application's states and the allowed moves. Submitting needs approval. |
| Multi-step | `worker/adapters.mjs` (`nextOn`, `advanceStep`), `worker/forms.mjs` (`fillSteps`) | Presses Next only when the step is complete, and only if Next keeps the answers in the page. |
| Form engine | `worker/forms.mjs`, `extension/fill.js` | Finds the form (also in iframes and open shadow roots), fills it from the candidate's data, uploads the resume. Shared by the cloud browser and the extension. |
| Readiness and outcome | `worker/readiness.mjs` | Decides whether the filled form can be sent, and reads the page after Submit. Also sees shadow-DOM fields and buttons. |
| Egress proxy | `worker/egress.mjs`, `worker/guard.mjs` | Every browser connection is vetted (no private addresses, no DNS rebinding). Unchanged by this phase. |
| Worker flow | `worker/main.mjs` | Opens the page, picks the adapter, walks the state machine, reports metrics with each result. |
| Run metrics | `server/src/routes/worker.rs` (`clean_metrics`) | Keeps the worker's metrics on the run (`draft.metrics.fill` / `.submit`). Only counts, flags, states and field provenance; no values, no page text. |
| Pipeline state | `server/src/run_state.rs` (`pipeline_state`) | Works the public state out from the database (`GET /api/me/agent/runs/{id}` → `pipelineState`), shown on the run page. |
| ATS analytics | `server/src/ats_analytics.rs`, `GET /api/admin/ats-analytics` | The 13 measures per ATS, each with numerator, denominator, sample size and a Wilson 95 % interval, plus the evidence-based support level. |

## 2. The adapter contract

```js
{
  id, name,                 // "lever", "Lever"
  priority,                 // 1, 2 or 3 (the brief's order)
  mode,                     // "automated" | "safe_fill" | "assisted"
  hosts: ["lever.co"],      // whole-domain match: notlever.co is not Lever
  signs: [/…/],             // markup an embedded form gives away (grnhse_app, data-automation-id, spl-* tags)
  multiStep,                // may the worker press Next? (only client-side steps; see 5)
  capabilities: { detection, navigation, login, extraction, classification, mapping,
                  required, choices, upload, multiStep, validation, submitPrep, verification },
                            // each "yes" | "partial" | "candidate" | "no"
  confirm: { url? },        // what the vendor's confirmation looks like, when known
  limitations: ["…"],       // printed in the compatibility matrix
}
```

`capabilityReport(adapter)` is the serializable card. A regression test
checks that every adapter states all 13 capabilities and at least one
limitation, that only Keka claims `verification: "yes"`, and that the
login-heavy systems (Workday, iCIMS) are `assisted`.

Capability values mean:

- **yes**: covered by a regression test against a mock of that vendor's form.
- **partial**: works in tests for the common case, with a known limitation.
- **candidate**: the candidate does it (sign-in, account creation, robot check).
- **no**: not supported.

These are fixture-level claims. Live support levels come only from live
evidence (section 7).

## 3. Detection

`pickAdapter({ applyUrl, pageUrl, frameUrl, signs })`, in this order:

1. the address of the frame that holds the form (Greenhouse embedded in a careers page),
2. the page's own address,
3. the job's apply link,
4. markup signs on the page or in the frame (`atsSigns()` reads only script and iframe
   addresses, ids, a few data attributes and custom tag names),
5. otherwise `CUSTOM`.

Domains match whole labels (`jobs.lever.co` yes, `notlever.co` and
`evil.test/jobs.lever.co` no). The server's `ats.rs` uses the same vendor
names, so analytics and the worker agree.

## 4. The state machine

```
DISCOVERED → MATCHED → FORM_REACHED → FORM_UNDERSTOOD → FILLING (→ FILLING per step)
 → FILLED → VALIDATED → APPROVAL_REQUIRED → APPROVED
 → (FORM_REACHED … VALIDATED again, the approved form is filled anew)
 → [CAPTCHA_REQUIRED →] SUBMITTING → SUBMITTED_UNCONFIRMED → SUBMITTED_CONFIRMED
```

Stops: `LOGIN_REQUIRED`, `CAPTCHA_REQUIRED`, `ANSWER_REQUIRED`,
`VALIDATION_FAILED`, `UPLOAD_FAILED`, `SUBMISSION_FAILED`,
`SUBMISSION_UNKNOWN`. MATRIX adds two of its own, both documented
where they are used: `FORM_NOT_FOUND` (no application form on the page)
and `CANDIDATE_ASSISTED` (a vendor or a step that is left to the candidate).
The run page also shows `CANCELLED` and `FAILED` for runs that ended
before anything was sent.

Rules the code enforces:

- `SUBMITTING` is reachable only from `VALIDATED` or `CAPTCHA_REQUIRED`, and
  `Pipeline.to("SUBMITTING")` throws unless the pipeline was opened for an
  approved submit task. A move the table doesn't allow throws too. The worker
  records it as `stateError` instead of reporting a state it never reached.
- `FILLED` can't jump to `APPROVAL_REQUIRED`: the readiness check (`VALIDATED`) is in between.
- `SUBMITTED_CONFIRMED` needs the employer's own evidence: its confirmation
  page or a new confirmation sentence (`readiness.mjs`, `judgeOutcome`),
  or a sentence the AI quotes that the API finds on the page. An accepted
  email, a pressed button, or the candidate's own "done" is `SUBMITTED_UNCONFIRMED`.
- Duplicate protection is unchanged: one live submission per application
  (`submissions_one_live`), the `/submitting` handshake before the click, and
  the lost-lease cleanup that marks a vanished browser as `submitted_unverified`.

The worker reports its trace (`states` with milliseconds). The server derives
`pipelineState` from the database, so the two can't drift apart:
`run_state::pipeline_state` maps stored status, browser task, stop code and
submission status onto the same names.

## 5. Multi-step forms

`fillSteps` fills the visible step, then, only when the adapter allows steps
(`multiStep: true`, which today is SmartRecruiters and `CUSTOM`):

1. it asks the readiness check. Next is pressed only if the one thing missing
   is a Submit button (every required field of this step is answered);
2. `nextOn()` marks a Next / Continue / Save and continue button. These words
   are never taken for Submit (`readiness.mjs`, `STEP`), even on a `<button type=submit>`;
3. `advanceStep()` presses it while every request that would write (POST, PUT,
   PATCH, DELETE, beacons) is stopped in the browser. If a stopped request
   carried any of the candidate's answers, the step saves to the employer
   before approval. The run stops with `step_saves_data` → `CANDIDATE_ASSISTED`;
4. if the page shows no new fields, it stops with `step_stuck`;
5. otherwise it fills the next step and repeats (at most 6 steps).

The submit task replays the same steps, so the approved keys are compared
across all steps. Only the final Submit is pressed without the write guard.
The regression suite shows that removing the guard makes the "saves" test
fail (the site receives the step's answers).

## 6. Shadow DOM and iframes

- `fill.js` collects controls through open shadow roots (`deepAll`), looks
  labels up in the field's own root (`rootOf`), takes a web component's
  `label` attribute, and checks visibility up through shadow hosts.
- `readiness.mjs` (`formState`) and `forms.mjs` (`fieldCount`) see fields and
  the Submit button inside open shadow roots. Playwright's CSS locators
  already pierce open roots, so the marked Submit/Next buttons are clicked there.
- Closed shadow roots can't be reached by any script. They are not supported.
- Iframes: `formFrame` picks the frame with the most fields. Cross-origin
  frames work when their address passes the egress checks.

## 7. Metrics, analytics and qualification

Each result carries `metrics`: adapter, how it was detected, states with
timings, steps, fields, fields understood (a dry run that types nothing),
filled, left, required left, resume asked/verified, multi-step, and per-field
provenance (`label`, `key`, `source`: rule/saved/ai/none, `result`). The API
keeps only those keys and plain values (`clean_metrics`).

`GET /api/admin/ats-analytics?days=90` (admin token) returns per ATS, live
jobs only (demo jobs excluded), with `numerator`, `denominator`,
`sampleSize`, `percent` (null without a denominator), `smallSample` (< 5) and
`wilson95` for each rate:

1. jobs discovered (a count); 2. pages reached; 3. forms understood;
4. forms filled; 5. required fields completed, plus field completion
(filled / filled + left), and forms validated; 6. known-field correctness:
**null in production**, because nothing records whether a value was right; it
is measured on fixtures only; 7. resume upload verified; 8. multi-step
completed; 9. candidate approval; 10. submission attempts (MATRIX browser
submissions only, not ones the candidate reported); 11. confirmed submissions
(also unconfirmed and failed, separately); 12. failure reasons (stop codes);
13. average fill time and average completion time, each with its sample size.

The stages are never combined into one success rate.

`qualification` gives the support level from live evidence only:
1 detected · 2 form reached · 3 understood · 4 filled and validated ·
5 resume upload verified · 6 multi-step done (or no multi-step flow seen) ·
7 a real submission confirmed by the employer's page. Levels are cumulative.
`productionSupported` additionally needs at least 5 distinct live forms
(nightly read-only checks plus real runs) and measured field completion. The
checks outside the data (CI green, no open critical security issue, login and
CAPTCHA limits documented) are listed under `manualChecks`. Fixture results
never raise a level.

## 8. What did not change

The egress proxy, the AI fact check, email handling, and the approval gate
are untouched. An adapter can only make the worker stop earlier (assisted
vendors, steps that save), never go further.
