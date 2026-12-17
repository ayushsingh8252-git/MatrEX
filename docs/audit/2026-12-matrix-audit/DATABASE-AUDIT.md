# Database audit

PostgreSQL 17, 43 tables including the migration log, 28 migrations. Checked on a fresh database and on a copy of the local development one.

| Check | Result |
|---|---|
| All 28 migrations on an empty database | Pass |
| Upgrade of a copy of the development data, migration 13 to 28 | Pass. Users (38), applications (6), jobs (317), runs (2) and resumes (17) all kept |
| One application per candidate and job | Five at once created one row |
| One live submission per application | Enforced by a unique index (migration 0028) |
| Duplicate open jobs (company, title, location) | 0 in 190 |
| Another user's records | 11 of 11 attempts returned 404 |
| Account deletion and data download | Pass (api-smoke) |
| Recovery after the database stops | 0.5 s after it returns; requests fail after 7.9 s |

## Findings

| Severity | Finding | Action |
|---|---|---|
| High | Migration 0028 is not committed | Commit it with the code that needs it |
| Medium | No restore from backup has been shown to work. `deploy/backup.sh` exists | Restore into an empty database, and write down the steps |
| Low | 8 foreign keys have no index: `job_id` in `applications`, `saved_jobs`, `notifications`, `hidden_jobs`, `form_canaries`, `job_impressions`; `user_id` in `contact_reports`, `contact_outreach` | One small migration |
| Low | The jobs list reads the whole table: 9 ms for 236 rows | Fine now; revisit at about 10,000 jobs |
| Low | The local development database is 15 migrations behind | Starting the current API upgrades it; that worked on a copy. Back it up first |

Encryption at rest depends on the hosting disk and was not checked.
