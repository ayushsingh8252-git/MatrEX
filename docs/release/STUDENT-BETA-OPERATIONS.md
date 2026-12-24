# Running the MATRIX student beta: operator's guide

This guide is for the person who runs the beta: inviting students, watching what MATRIX does for them, and stopping it when something goes wrong.

Every control here is an API call with the admin token. **There is no admin web page.** Examples use `curl` on the server, where `.env` holds `ADMIN_TOKEN`:

```sh
cd ~/matrix && set -a && . ./.env && set +a
A="x-admin-token: $ADMIN_TOKEN"; U="https://$DOMAIN/api"
```

**Status: these controls are on `final-release`, not on production.** Production runs the 19 December code (`3b40888`), which has none of the invite, stop, allowance or history endpoints. It also hasn't answered since 23 December. Nothing below can be used until `final-release` is deployed (`PRODUCTION-DEPLOYMENT-REPORT.md`).

## 1. Before inviting anyone

| Setting (`.env` on the server) | Value for the beta | Why |
|---|---|---|
| `SIGNUP_INVITE_ONLY` | `true` | No account without an invite link. MATRIX doesn't verify email addresses, so an email list alone lets whoever types an invited address first take the account. The link proves the invite reached the student |
| `SIGNUP_ALLOWED_EMAILS` | empty | Ignored while invite-only is on. Kept for an open-to-a-college setup later |
| `ADMIN_TOKEN` | 16+ random characters | Every command here |
| `ALERT_WEBHOOK_URL` or `ALERT_TELEGRAM_CHAT_ID` | **your** channel | Stops, failures, unknown outcomes and sign-in anomalies are reported there. Test it with `curl -X POST -H "$A" $U/admin/alerts/test` |
| `GROQ_API_KEY` | production's own key | Not the laptop's (`SECURITY-AUDIT.md` SA-01) |
| `AI_DAILY_REQUESTS` | below the provider's daily limit, e.g. `80` on Groq's free tier of 100 | All students together. When spent, AI help pauses until midnight UTC, students are told, and you get an `ai_budget` alert |
| `AI_DAILY_TOKENS` | optional | A second cap, in tokens |
| `AI_FALLBACK` | empty (off) | `anthropic` asks Claude when Groq is out of quota or failing. Turn it on only after the privacy notice names Anthropic, because it sends students' text to a second provider |

A setting MATRIX can't read stops the API at start, with a message saying which one. For example, `SIGNUP_INVITE_ONLY=maybe` is refused rather than read as "no".

## 2. Inviting a student

```sh
curl -s -X POST -H "$A" -H 'content-type: application/json' \
  -d '{"email":"student@college.edu","days":7,"note":"cohort 1"}' $U/admin/invites
```

The answer includes:
- `link`: send it to the student yourself, privately, by email or chat. **MATRIX doesn't send invitation emails.** The link is shown only in this answer and can't be read back later: only its hash is stored. If you lose it, make a new invite.
- `expiresAt`: 7 days by default, 1 to 30 with `days`.
- `accountExists`: `true` if that email already has an account, so no invite is needed.
- `replaced`: a previous open invite for the same email, now revoked. Only the newest link works.

**What the student does:**
1. Opens the link. The sign-up page says "You're invited as student@college.edu. This link works once, until <date>." The email field is filled in and locked.
2. Chooses a password and signs up, or presses **Sign up with Google** with that same Google address. Google proves the address, so the open invite is enough there.
3. The link is used up. Opening it again says it "has expired or was already used. Ask the MATRIX team for a new one."

**If it goes wrong:**

| Student sees | Cause | You do |
|---|---|---|
| "This invite link has expired or was already used" | Used, revoked, expired, or mistyped | Check `GET $U/admin/invites`; make a new one |
| "This invite is for a different email address" | They changed the email on the form | Ask them to use the invited address, or invite the address they want |
| "MATRIX is in a closed beta… Ask the MATRIX team for an invite link" | They went to sign-up without the link | Send the link again, or a new one |
| Google: "not invited" | Their Google address differs from the invited one | Invite the Google address |

**List and revoke:**

```sh
curl -s -H "$A" $U/admin/invites                       # status: open, used, revoked, expired
curl -s -X POST -H "$A" $U/admin/invites/<id>/revoke   # an open link stops working
```

A used invite can't be revoked (409): pause the account instead (§5).

## 3. Consent

| What | How MATRIX handles it | Your part |
|---|---|---|
| Privacy notice | `/privacy`, linked from sign-up. States what is kept, for how long, which providers see what, and that hosting is in Sydney | Have each student read it before you invite them. It hasn't been reviewed by a lawyer (`FINAL-SECURITY-AUDIT.md` §3) |
| AI help | Off for every student until they turn it on in Settings | None |
| Each application | Nothing is filled, submitted or emailed before the student approves it; Submit is pressed once; an unknown outcome is never retried | None |
| **Supervised real applications** (the beta's first ones) | Recorded per submission: the approval it rests on (`{step, at}`), in `GET /admin/submissions` | **Written consent from each student before their first real application**: that MATRIX may submit to the employers they approve, that you will watch, and that they can stop at any time. Keep it outside MATRIX. MATRIX has no consent form for this |

## 4. Limits

**Per student, per day** (fixed in code):

| What | Limit |
|---|---|
| Application runs | 20 (3 per company) |
| Cloud-browser fills | 10 |
| "Send it for me" emails | 10 |
| Job links read (Apply Anywhere) | 30 (3 at once) |
| Assistant messages | 60 |
| Extension form mappings | 30 |
| AI answer drafts / tailored resumes / resume suggestions | 20 / 20 / 15 |
| Outreach emails | 25 |
| Feedback messages | 20 |

**All students together:** `AI_DAILY_REQUESTS` and `AI_DAILY_TOKENS` (§1). Today's use:

```sh
curl -s -H "$A" $U/admin/switches | jq .aiToday   # {requests, tokens, maxRequests, maxTokens}; renews at 00:00 UTC
```

Changing a per-student limit means changing the constant and deploying. There is no per-student override.

## 5. Watching the beta

| Question | Command |
|---|---|
| Who has an account, and what are they doing? | `GET $U/admin/users`: email, how they signed up, when, last sign-in, paused and why, applications, `runsLast7Days`, `aiUsesLast24h`, `runsHandedBackLast7Days` |
| What was sent, for whom, on whose approval, with what result? | `GET $U/admin/submissions?days=7`: employer, ATS, method, status, outcome (`confirmed` / `unconfirmed` / `unknown` / `failed`), approval, evidence kind and reference, failure reason |
| Is anything wrong now? | `GET $U/admin/alerts`, and your alert channel |
| What do students say? | `GET $U/admin/feedback?status=new`, then reply with `PATCH $U/admin/feedback/<id>` and `{"status":"resolved","reply":"…"}` |
| Is MATRIX healthy? | `GET $U/health`: database, cloud browser, `ai` (ok / paused / failing / stopped), `applying` (on / stopped) |
| Which platforms work? | `GET $U/admin/ats-analytics` |

**Every application with outcome `unknown`** alerts you once. Ask the student to check their email, then mark the result in the app ("Did your application arrive?"). MATRIX never presses Submit again on its own.

**Audit log** (on the server):
```sh
docker compose exec db psql -U matrix -c \
  "SELECT at, user_id, action, detail FROM audit_log
   WHERE action LIKE 'invite\_%' OR action LIKE 'switch\_%' OR action LIKE 'account\_%'
   ORDER BY at DESC LIMIT 50"
```
- **Operator actions without a student:** `invite_created`, `invite_revoked`, `switch_stopped` (with the reason), `switch_resumed`.
- **On the student's row:** `invite_used`, `account_suspended`, `account_resumed`.
- **Invites** are logged by id, never by email.

## 6. Pausing one student

```sh
curl -s -X POST -H "$A" -H 'content-type: application/json' -d '{"reason":"asked to stop"}' $U/admin/users/<id>/suspend
curl -s -X POST -H "$A" $U/admin/users/<id>/resume
```

Pausing:
- ends their sessions, extension tokens and Telegram link;
- refuses sign-in by password, Google and Telegram;
- keeps all their data.

Use it for a student who leaves the beta, an account that looks compromised, or a student whose applications need a pause.

## 7. Emergency stops

| Stop | What stops | What keeps working |
|---|---|---|
| `automation` | Starting, retrying, filling and sending applications; follow-up emails; the extension's fill; the cloud browser takes no new work. **A run already in the browser is refused at Submit** and handed to the student | Signing in, browsing jobs, profiles, AI help |
| `ai` | Every AI call: assistant, drafts, form-label matching, vision. Nothing reaches a provider. The assistant tells students AI help is off | Everything else; forms are still filled from the profile |

```sh
curl -s -X POST -H "$A" -H 'content-type: application/json' -d '{"reason":"wrong answers on Lever"}' $U/admin/switches/automation/stop
curl -s -X POST -H "$A" $U/admin/switches/automation/resume
curl -s -H "$A" $U/admin/switches
```

- **Restarts:** a stop stays on across restarts and deploys.
- **Reminders:** while it is on, every alert round reports "Applying is STOPPED" (or "AI is STOPPED"), then RESOLVED when you resume.
- **`browserRunsStopping`:** in the stop's answer, the number of runs that were in the cloud browser at that moment. Each one stops before Submit.

**When to stop `automation`:** a wrong or unapproved application went out; a platform started answering differently (wrong fields, duplicate submissions); a student reports something sent that they didn't approve. Then:
1. Stop.
2. Read `admin/submissions` to find what was sent.
3. Contact the affected employers and students.
4. Fix and deploy.
5. Resume.

**When to stop `ai`:** a provider bill or quota surprise; a suspected leaked key; AI text that invents facts. Without a key at all, AI help is simply off.

## 8. Incidents

| Situation | First action | Then |
|---|---|---|
| Production down (alert from the uptime monitor) | AWS console: instance state, status checks, security group | `PRODUCTION-RECOVERY-REPORT.md` |
| An application went out that the student didn't approve | Stop `automation` | §7; tell the student; keep the evidence; treat as a P0 defect |
| A key may have leaked | Stop `ai` | Create a new key, put it in `.env`, restart the API, revoke the old key, resume |
| A student's account may be taken over | Pause it (§6) | Have them reset the password from a new link; resume |
| Many failed sign-ins (`auth_anomaly` alert) | `docker compose logs api --since 30m`, look at the source IPs | Per-IP limits already apply; block at the security group if it continues |

## 9. Ending the beta

- **Students:** Settings → **Download my data** (everything, including feedback) and **Delete account**.
- **You:**
  - pause remaining accounts;
  - stop `automation`;
  - keep the backups for the 30 days the privacy notice promises, then let them expire. The S3 lifecycle deletes them; nothing to do.

## 10. What isn't built

These are said plainly so nobody plans around them:
- **No admin web page.** Everything is `curl` with the admin token.
- **No invitation emails.** You send the link.
- **No per-student limit overrides.** The limits are constants.
- **One admin token.** The audit log can't tell two operators apart.
- **No in-app consent record for real submissions.** Keep written consent outside MATRIX.

## 11. How these controls are tested

| Control | Test |
|---|---|
| Invites: made, hash-only, looked up, required, one email, used once, listed, replaced, revoked, expired, audited without email | `scripts/ops-e2e.mjs` §2d |
| Invite-only overrides the list | Rust: `invite_only_closes_sign_up_without_a_link_even_for_listed_emails` |
| Pausing | `ops-e2e.mjs` §2c |
| Emergency stops: refused while stopped, kept in the database and through an API restart, alerted, resumed, RESOLVED, AI stop shown, audit | `ops-e2e.mjs` §3b; Rust: `a_stop_blocks_only_its_own_part` |
| AI allowance and circuit breaker | Rust: `llm.rs` tests (`SECURITY-AUDIT.md` §6) |
| Application history | `ops-e2e.mjs` §5 |
| Admin users list fields | `ops-e2e.mjs` §2d |
| What the student sees: the invite page, its date, the locked email, a used link, sign-up without a link, the AI stop in the assistant, a 375 px phone | `scripts/ux-beta-e2e.mjs`, in Chromium against the built web app (how to run it is at the top of the file) |

Results: `PRODUCTION-DEPLOYMENT-REPORT.md` §2.
