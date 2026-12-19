# Deployment checklist

For deploying this work to matrix.ayushships.in. Every step has a check; don't tick a step without it.

## Before

- [ ] Work committed on a branch, and CI (`.github/workflows/ci.yml`) green on GitHub: frontend, api (tests, `cargo audit`, migrations), worker (egress, ATS regression), smoke.
- [ ] Backup taken: `deploy/backup.sh`. Check: the new `db-*.dump` exists and is not empty.
- [ ] Restore drill on the server: `deploy/restore-test.sh`. Check: "restore test passed".
- [ ] `.env` mail settings, one form only: `SMTP_URL` + `SMTP_FROM`, **or** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` (+ `SMTP_FROM` unless `SMTP_USER` is an address). A half setup now stops the API: check `docker compose config` shows the values you expect.
- [ ] `EMAIL_WEBHOOK_SECRET` (32+ characters) if a delivery provider will post reports.
- [ ] `WORKER_ALLOW_HOSTS` is empty in production (`docker-compose.prod.yml` sets it).

## Deploy

- [ ] `docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker up -d --build`
- [ ] Migrations: `SELECT max(version) FROM _sqlx_migrations` returns 31.
- [ ] API log says `application email configured (SMTP)`, or `off` if you meant it to be.
- [ ] Worker log says `worker ready`; it must not print `egress refused` for ordinary job sites.

## After

- [ ] `GET /api/admin/smtp` (admin token): connection valid, authenticated.
- [ ] `POST /api/admin/smtp/test` to your own inbox, then confirm the code: proves arrival, not just acceptance.
- [ ] One dry-run fill of a known Keka form from the app; check the screenshots arrive and nothing was submitted.
- [ ] From the server: the worker cannot reach `http://169.254.169.254/` (an apply URL pointing there must be refused with "MATRIX's browser doesn't open this address").
- [ ] My applications shows the new notice and, for any emailed application, "Sent, not confirmed".
- [ ] Sweeper: log line `run sweeper:` appears only when a run was resumed or ended.

## Roll back

- Previous images: `docker compose ... up -d` with the previous commit.
- Migrations 0029 (indexes) and 0030 (delivery columns, `bounced` status) are additive: leave them in place. The previous code ignores the new columns; it would show a `bounced` submission's status as plain text, and would not let it be sent again until that row is marked `failed`.
