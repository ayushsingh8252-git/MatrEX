# Deployment runbook: `final-release` to matrix.ayushships.in

**Status: not deployed. Needs your authorization.**
- Production was last inspected on 19 December 2026: commit `3b40888`, migrations 1–30, no backup cron, no alerting, SMTP off.
- **Since at least 04:00 UTC on 23 December it doesn't answer**: HTTPS, HTTP and SSH all time out, from inside and outside.
- This runbook takes it to `final-release`, with migrations up to 39 (0039: invitations and emergency stops, two new tables).
- The general checklist, with each step's check, is `docs/v2/DEPLOYMENT_CHECKLIST.md`. Server setup is `deploy/EC2.md`. This page gives the order for this release.

## Before anything: get the server back

1. In the AWS console (ap-southeast-2), open EC2 → the instance:
   - **state**: is it running?
   - **status checks**: 2/2?
   - **security group inbound**: are 443 and 80 open to everyone, and 22 open to your address?
   - **elastic IP**: is it still 54.252.179.150?
2. If it is stopped, start it. If a status check fails, look at the instance screenshot or the system log; a full disk is the usual cause, so check `df -h` once you're in.
3. Once you can SSH in, **don't deploy yet**. First run `cd ~/matrix && docker compose ps` and `git rev-parse --short HEAD`, and keep a backup as in §1.
4. Add an outside uptime monitor on `https://matrix.ayushships.in/api/health` (UptimeRobot or similar, every 5 minutes, alerting you directly). Without one, nobody hears when the whole server is down, which is what happened here.

```bash
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker'
```

## 0. Before the day

1. Open a pull request `final-release` → `main`; wait for CI (frontend, api tests and `cargo audit`, worker egress and ATS regression, smoke, e2e). Merge.
2. Decide and collect:
   - the invited students' emails. You will make an invite link for each after deploying (`STUDENT-BETA-OPERATIONS.md` §2); they don't go in `.env`;
   - **a new Groq key for production only** (`SECURITY-AUDIT.md` SA-01), or AI help off;
   - **the backup role's policy updated** to `s3:PutObject` + `s3:GetObject` on the objects and `s3:ListBucket` on the bucket (`deploy/EC2.md` §7). Without `ListBucket`, this release's `backup.sh` fails every night, by design (FX-31). Turn on bucket versioning too;
   - an alert channel: a Slack/Discord/ntfy webhook URL, and/or a Telegram chat id for the existing bot;
   - the AI plan: Groq's paid tier, or AI help off for the beta (see `FINAL-AI-EVALUATION.md`);
   - optionally SMTP for "Send it for me".
3. Pick a quiet hour. Tell the students that MATRIX will be unavailable for about 15 minutes.

## 1. Back up and prove the backup (on the server)

```bash
cd ~/matrix
git rev-parse --short HEAD                  # note it: 3b40888 expected
./deploy/backup.sh                          # the script from the OLD checkout is fine for this one
ls -l ~/backups | tail -2                   # db-<stamp>.dump and uploads-<stamp>.tgz, non-empty
MSYS_NO_PATHCONV=1 ./deploy/restore-test.sh # must end "restore test passed"
```

Keep the name of this `db-<stamp>.dump`: it is the only way back to the old schema. Copy it off the server too (`aws s3 cp` to `BACKUP_BUCKET`, or `scp` to your machine).

## 2. Configure

Add to `~/matrix/.env` (values never pasted into chat or tickets):

```
SIGNUP_INVITE_ONLY=true                # accounts only from invite links (STUDENT-BETA-OPERATIONS.md)
SIGNUP_ALLOWED_EMAILS=                 # empty: ignored while invite-only is on
ALERT_WEBHOOK_URL=<webhook>            # and/or
ALERT_TELEGRAM_CHAT_ID=<chat id>
GROQ_API_KEY=<production's own key>    # not the laptop's
AI_DAILY_REQUESTS=<below the tier's daily limit, e.g. 80 on the free tier>
```

Check that `WORKER_ALLOW_HOSTS` and `INTAKE_ALLOW_HOSTS` are empty: `dc config | grep ALLOW_HOSTS`.

## 3. Deploy

```bash
cd ~/matrix && git fetch && git checkout main && git pull
dc up -d --build                                  # builds api, worker, web; the API migrates at start
dc exec -T db psql -U matrix -d matrix -Atc "SELECT max(version), bool_and(success) FROM _sqlx_migrations"   # 39|t
dc ps                                             # api, db healthy; worker healthy within 2 min; web running
dc logs api | grep -E "operations alerts|panic"   # "operations alerts on (webhook, telegram)"; no panic
```

If the API doesn't come up, read `dc logs api | tail -50` first. Don't touch `_sqlx_migrations`.

## 4. Verify (each must pass)

```bash
curl -fsS https://matrix.ayushships.in/api/health                       # "status":"ok", "database":"ok", "cloudBrowser":"online"
curl -sI https://matrix.ayushships.in/ | grep -i content-security-policy  # script-src 'self'
curl -fsS -X POST -H "x-admin-token: $ADMIN_TOKEN" https://matrix.ayushships.in/api/admin/alerts/test   # "ok":true, and it arrives
```

In a browser (signed in as yourself, not a student):

- [ ] The app loads, no console errors; `/privacy` opens.
- [ ] Sign-up without a link says "closed beta… ask for an invite link". An invite link for your own test address works once: `POST /api/admin/invites`, open the link, sign up, open it again ("expired or was already used"). Delete the test account after: Settings → Delete permanently.
- [ ] `GET /api/admin/switches` shows both switches on and `aiToday`. `POST /api/admin/switches/automation/stop`, then the alert "Applying is STOPPED" arrives; `…/resume`, then RESOLVED.
- [ ] `curl -fsS https://matrix.ayushships.in/api/health` shows `"applying":"on"` and an `"ai"` state.
- [ ] Settings → Beta feedback: send one; the alert arrives without its text; `GET /api/admin/feedback` shows it.
- [ ] Settings → Sign out of all devices signs you out.
- [ ] Apply Anywhere refuses `http://169.254.169.254/latest/meta-data/`.
- [ ] A dry-run fill of a known open form (Greenhouse, Lever or Ashby): screenshots arrive, **nothing submitted** (cancel before approving Submit).

## 5. Turn on operations

```bash
cd ~/matrix
./deploy/backup.sh                                 # "... copied to S3" when BACKUP_BUCKET is set
./deploy/verify-backup.sh                          # "local backup verified", then "S3 backup verified"
./deploy/verify-backup.sh --from-s3                # the S3 copy alone: proves the bucket, its IAM role and a real restore
./deploy/healthcheck.sh --dry-run                  # no problems listed
./deploy/install-ops-cron.sh                       # three entries: health 5 min, backup 02:30, verify (local + S3) Sun 03:30
```

If `--from-s3` says it couldn't list or download, the instance role lacks `s3:ListBucket` or `s3:GetObject` on `BACKUP_BUCKET`. Fix the role before inviting anyone: a backup that can't be read back isn't a backup.

Next morning: `tail ~/matrix-ops.log` shows the night's backup, and `ls ~/backups/last-success` is fresh. The health check alerts if the S3 copy hasn't been restore-checked for 8 days (`s3verify`).

## 6. Roll back

In order of preference (details in `docs/v2/DEPLOYMENT_CHECKLIST.md` §5):

1. **Roll forward**: fix on a new commit, `git pull && dc up -d --build`.
2. **Web only**: rebuild `web` from the previous commit if only a page is broken.
3. **Restore the pre-deploy dump** (last resort; loses everything written since): back up once more, stop api and worker, drop and recreate the database, `pg_restore --no-owner --exit-on-error` the step-1 dump, `git checkout 3b40888 && dc up -d --build`, restore uploads. Old code refuses to start on the migrated database ("migration 31 was previously applied but is missing"), so this restore is required to go back.

## 7. After deploying

- Record the deployed commit and the time in `docs/release/MATRIX-FINAL-RELEASE-DECISION.md` (Deployment status).
- Invite the students with `FINAL-STUDENT-ONBOARDING.md`, the MATRIX address, and the `extension` folder.
- Watch the first week: alerts channel, `GET /api/admin/feedback?status=new` daily, `GET /api/admin/metrics?days=1`.

## 8. Running the beta

```bash
H="x-admin-token: $ADMIN_TOKEN"; A=https://matrix.ayushships.in/api/admin
curl -fsS -H "$H" $A/users                     # every account: sign-up source, last sign-in, applications, runs this week, paused?
curl -fsS -H "$H" -X POST $A/users/<id>/suspend -H 'content-type: application/json' -d '{"reason":"..."}'
curl -fsS -H "$H" -X POST $A/users/<id>/resume
```

- **Pause, don't delete.** Use it for abuse, a lost phone, or a student who asks to stop for now. Pausing ends their sessions, disconnects the extension and unlinks Telegram, and nothing new starts. A browser task already running finishes, so check `GET /api/admin/metrics?days=1` afterwards. The student keeps their data; they can ask you for an export. A wrong password never reveals that an account is paused; the right one gets "paused by the MATRIX team".
- **The `ai_quota` alert** means the AI provider's quota is used up. AI help is paused for everyone until the time in the alert; students get templates and rules and are told when AI help is back. Nothing to do unless it happens daily, in which case buy the paid tier.
- **Telegram in a closed beta.** Students connect Telegram from Settings → Connect Telegram after signing up on the website. The bot doesn't create accounts while `SIGNUP_INVITE_ONLY` or `SIGNUP_ALLOWED_EMAILS` is set.
- **Invitations, emergency stops, the AI allowance and the application history:** `STUDENT-BETA-OPERATIONS.md`.
- **Weekly.** `tail ~/matrix-ops.log` should show Sunday's "local backup verified" and "S3 backup verified".
