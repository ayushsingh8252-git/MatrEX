# Deployment checklist and runbook

For deploying `main` to matrix.ayushships.in (the EC2 host in `deploy/EC2.md`, checkout in `~/matrix`). Every step has a check; don't tick a step without it. Commands assume the alias from EC2.md:

```bash
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker'
```

Migrations up to **0037** ship with `final-release` (0032 Apply Anywhere, 0033 submission outcome, 0034–0035 company state, 0036 operations alerts, 0037 beta feedback). The server last inspected (19 December 2026) was at 30, so 31–37 run at the next start. 0032 and later are forward-only in practice: see "Roll back" before you start. The release-specific order of steps is in `docs/release/FINAL-DEPLOYMENT-RUNBOOK.md`.

## 1. Before

- [ ] CI green on GitHub for the commit you deploy: frontend, api (tests, `cargo audit`, migrations), worker (egress, ATS regression), smoke, e2e (cloud browser and Apply Anywhere).
- [ ] `.env` mail settings, one form only: `SMTP_URL` + `SMTP_FROM`, **or** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` (+ `SMTP_FROM` unless `SMTP_USER` is an address). A half setup stops the API. Check: `dc config | grep -E 'SMTP_(URL|HOST|FROM)'` shows what you expect (it prints the values: don't paste them anywhere).
- [ ] `WORKER_TOKEN` (32+ characters) and `ADMIN_TOKEN` set; `EMAIL_WEBHOOK_SECRET` (32+) if a delivery provider posts reports.
- [ ] `WORKER_ALLOW_HOSTS` and `INTAKE_ALLOW_HOSTS` empty: `dc config | grep ALLOW_HOSTS` shows two empty values.
- [ ] `SIGNUP_ALLOWED_EMAILS` lists the invited students (or their college's `@domain`) for a closed beta; empty means anyone with the address can sign up.
- [ ] `ALERT_WEBHOOK_URL` and/or `ALERT_TELEGRAM_CHAT_ID` set, so operations alerts reach someone.
- [ ] Note the commit now running, for a roll-forward reference: `git -C ~/matrix rev-parse --short HEAD`.

## 2. Backup (minutes before the deploy)

```bash
cd ~/matrix && ./deploy/backup.sh
ls -l ~/backups | tail -2          # db-<stamp>.dump and uploads-<stamp>.tgz, both non-empty
MSYS_NO_PATHCONV=1 ./deploy/restore-test.sh   # (the variable only matters on Windows)
```

- [ ] Both files exist and aren't empty.
- [ ] `restore-test.sh` ends with `restore test passed` (every table's row count **and contents** equal, migrations equal, uploads unpack).
- [ ] Keep the pre-deploy `db-<stamp>.dump` name: it is the only way back to the old schema.

## 3. Deploy and migrate

```bash
cd ~/matrix && git pull && dc up -d --build
dc exec -T db psql -U matrix -d matrix -Atc "SELECT max(version), bool_and(success) FROM _sqlx_migrations"
```

- [ ] Returns `37|t`. The API applies migrations at start; if it doesn't come up, read `dc logs api | tail -50` before anything else.
- [ ] `dc ps` shows api `healthy`, db `healthy`, worker and web `running`.
- [ ] API log says `application email configured (SMTP)`, or `off` if you meant it to be: `dc logs api | grep 'application email'`.
- [ ] Worker log says `worker ready`, and no `egress refused` for ordinary job sites: `dc logs worker | tail -20`.

## 4. Verify

```bash
curl -fsS https://matrix.ayushships.in/api/health
curl -fsS -H "x-admin-token: $ADMIN_TOKEN" https://matrix.ayushships.in/api/admin/smtp
curl -fsS -H "x-admin-token: $ADMIN_TOKEN" "https://matrix.ayushships.in/api/admin/metrics?days=1" | head -c 2000
```

(`$ADMIN_TOKEN`: export it in the shell from `.env` for this session; never paste it into a ticket or chat.)

- [ ] Health is `{"status":"ok",…}`.
- [ ] SMTP: connection valid, authenticated. Then `POST /api/admin/smtp/test` to your own inbox and confirm the code: that proves arrival, not just acceptance.
- [ ] Metrics answer and include `submissionOutcomes` and `jobLinks` (new in this release).
- [ ] Security smoke, signed in as a test candidate in the web app: paste `http://169.254.169.254/latest/meta-data/`, `http://localhost:8080/api/health` and `http://db:5432/` under Apply Anywhere. All three are refused at once and nothing is listed.
- [ ] Worker egress: start a dry-run fill of a known Keka form from the app; screenshots arrive; nothing submitted. An apply URL pointing at `http://169.254.169.254/` is refused with "MATRIX's browser doesn't open this address".
- [ ] Intake smoke: paste one real public job link (a Greenhouse, Lever or Ashby job). It is read, appears only under Apply Anywhere, and is **not** in Discover Jobs or `GET /api/jobs`. Don't press Submit on it unless you mean to apply.
- [ ] Sweeper: `run sweeper:` appears in the API log only when a run was resumed or ended.
- [ ] Alerts: `curl -X POST -H "x-admin-token: $ADMIN_TOKEN" https://matrix.ayushships.in/api/admin/alerts/test` answers `"ok":true` and the message arrives in the channel.
- [ ] Operations cron: `./deploy/install-ops-cron.sh` lists three entries; `./deploy/healthcheck.sh --dry-run` reports no problem except, before the first night, the backup checks.
- [ ] Headers: `curl -sI https://matrix.ayushships.in/ | grep -i content-security-policy` shows `script-src 'self'`; the app's pages load without console errors.
- [ ] Closed beta: signing up with an address not on `SIGNUP_ALLOWED_EMAILS` says "closed beta"; an invited one works.
- [ ] Worker health: `dc ps` shows the worker `healthy` within 2 minutes (heartbeat check).

## 5. Roll back, or roll forward

**What really happens with old code on the new database** (tested 22 December 2026, previous release against a migrated copy): the old API refuses to start, with `migration 32 was previously applied but is missing in the resolved migrations`, and `restart: unless-stopped` keeps restarting it. It cannot show candidates' pasted jobs, because it never serves a request; but the whole site is down.

So, in order of preference:

1. **Roll forward.** Fix the problem on a new commit and deploy it (`git pull && dc up -d --build`). Nothing is lost.
2. **Web app only.** A broken page, with the API fine: rebuild only `web` from the previous commit. The API stays on the new schema.
3. **Restore the pre-deploy backup** (last resort: everything written since the backup is lost, including applications sent in between). Take one more backup first (`./deploy/backup.sh`), so nothing is lost for good. Then recreate the database (`pg_restore --clean` alone fails: the new `job_intakes` table isn't in the old dump and still points at `jobs`):

   ```bash
   cd ~/matrix && dc stop api worker
   dc exec -T db dropdb -U matrix --force matrix
   dc exec -T db createdb -U matrix matrix
   dc exec -T db pg_restore -U matrix -d matrix --no-owner --exit-on-error < ~/backups/db-<stamp>.dump
   git checkout <previous commit> && dc up -d --build
   dc exec -T api tar -C /data -xzf - < ~/backups/uploads-<stamp>.tgz
   ```

   Check: `SELECT max(version) FROM _sqlx_migrations` returns 31 and the old API is healthy. (Procedure tested 22 December 2026 on a copy: the restored database was identical, table by table, to the pre-deploy one.)

**Never** delete rows from `_sqlx_migrations` to make old code start: that code doesn't filter on `jobs.owner_id`, so candidates' pasted jobs and the employers made for them would be listed to everyone.

Migrations 0029–0031 are additive and the previous release already ran them.
