# Deployment runbook: `final-release` to matrix.ayushships.in

**Status: not deployed. Needs your authorization.** Production was last inspected on 19 December 2026: commit `3b40888`, migrations 1–30, no backup cron, no alerting, SMTP off. This runbook takes it to `final-release` (migrations to 37). The general checklist, with each step's check, is `docs/v2/DEPLOYMENT_CHECKLIST.md`; server setup is `deploy/EC2.md`. This page is the order for this release.

```bash
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker'
```

## 0. Before the day

1. Open a pull request `final-release` → `main`; wait for CI (frontend, api tests and `cargo audit`, worker egress and ATS regression, smoke, e2e). Merge.
2. Decide and collect:
   - the invited students' emails (or their college's `@domain`) for `SIGNUP_ALLOWED_EMAILS`;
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
SIGNUP_ALLOWED_EMAILS=<emails or @domain, comma-separated>
ALERT_WEBHOOK_URL=<webhook>            # and/or
ALERT_TELEGRAM_CHAT_ID=<chat id>
```

Check that `WORKER_ALLOW_HOSTS` and `INTAKE_ALLOW_HOSTS` are empty: `dc config | grep ALLOW_HOSTS`.

## 3. Deploy

```bash
cd ~/matrix && git fetch && git checkout main && git pull
dc up -d --build                                  # builds api, worker, web; the API migrates at start
dc exec -T db psql -U matrix -d matrix -Atc "SELECT max(version), bool_and(success) FROM _sqlx_migrations"   # 37|t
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
- [ ] Sign-up with an address **not** on the list says "closed beta"; an invited address works (delete the test account after: Settings → Delete permanently).
- [ ] Settings → Beta feedback: send one; the alert arrives without its text; `GET /api/admin/feedback` shows it.
- [ ] Settings → Sign out of all devices signs you out.
- [ ] Apply Anywhere refuses `http://169.254.169.254/latest/meta-data/`.
- [ ] A dry-run fill of a known open form (Greenhouse, Lever or Ashby): screenshots arrive, **nothing submitted** (cancel before approving Submit).

## 5. Turn on operations

```bash
cd ~/matrix
./deploy/backup.sh && ./deploy/verify-backup.sh   # the new scripts: "backup verified"
./deploy/healthcheck.sh --dry-run                  # no problems listed
./deploy/install-ops-cron.sh                       # three entries: health 5 min, backup 02:30, verify Sun 03:30
```

Next morning: `tail ~/matrix-ops.log` shows the night's backup; `ls ~/backups/last-success` is fresh; the S3 copy exists if `BACKUP_BUCKET` is set.

## 6. Roll back

In order of preference (details in `docs/v2/DEPLOYMENT_CHECKLIST.md` §5):

1. **Roll forward**: fix on a new commit, `git pull && dc up -d --build`.
2. **Web only**: rebuild `web` from the previous commit if only a page is broken.
3. **Restore the pre-deploy dump** (last resort; loses everything written since): back up once more, stop api and worker, drop and recreate the database, `pg_restore --no-owner --exit-on-error` the step-1 dump, `git checkout 3b40888 && dc up -d --build`, restore uploads. Old code refuses to start on the migrated database ("migration 31 was previously applied but is missing"), so this restore is required to go back.

## 7. After deploying

- Record the deployed commit and the time in `docs/release/MATRIX-FINAL-RELEASE-DECISION.md` (Deployment status).
- Invite the students with `FINAL-STUDENT-ONBOARDING.md`, the MATRIX address, and the `extension` folder.
- Watch the first week: alerts channel, `GET /api/admin/feedback?status=new` daily, `GET /api/admin/metrics?days=1`.
