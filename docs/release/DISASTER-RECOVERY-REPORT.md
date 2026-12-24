# Disaster recovery report: MATRIX, 24 December 2026

**Production has no proven backup today.**
- On 19 December, the last inspection, production had no backup cron.
- Since 23 December it can't be reached, so whether any backup exists there is unknown.
- **If the instance's disk were lost now, every student account and application since launch would be lost.** That is the highest DR risk, and only access to the server fixes it (`PRODUCTION-RECOVERY-REPORT.md`).

**The backup and restore procedure on `final-release` works, measured on test stacks** (§3):
- dump;
- archive;
- read-back check;
- S3 copy with size check;
- restore check;
- rebuilding MATRIX on an empty stack from the dump alone.

It has never run against production's real database, S3 bucket or IAM role.

## 1. Objectives

| | Target for the beta | What the design gives | Proven? |
|---|---|---|---|
| **RPO** (data lost at worst) | 24 h | Nightly backup at 02:30 UTC, so up to 24 h. The S3 copy follows within minutes | On test stacks only |
| **RTO**, same server (bad deploy, damaged database) | 1 h | Restore the newest dump into the running stack: seconds for a beta-sized database (§3), plus the operator's reaction time | Measured on test stacks |
| **RTO**, server lost | 4 h | A new EC2 instance per `deploy/EC2.md`, the repository at the deployed commit, `.env` from your safe copy, the newest S3 dump restored, DNS pointed at the new address | Not rehearsed end to end on AWS. The MATRIX part (empty stack to a healthy API from a dump) is measured (§3) |

The 4 h figure is an estimate. It is dominated by manual AWS steps: launch, Docker install, clone, `.env`, Elastic IP or DNS, Caddy's certificate. Those were not timed here.

## 2. What is backed up, and where

| Data | How | Kept | Where |
|---|---|---|---|
| Database (accounts, profiles, applications, runs, submissions, audit log) | `pg_dump --format=custom` while running, written under a temporary name and renamed only after `pg_restore --list` reads it back | 7 days on the server | `~/backups`, folder 700, files 600 |
| Uploads (resumes, screenshots) | `tar` of the API's `/data/uploads`, then unpacked to check it | 7 days | `~/backups` |
| Both, off-site | `aws s3 cp --sse AES256`; size compared with the local file (FX-27); missing `s3:ListBucket` named (FX-31) | 30 days (bucket lifecycle) | S3. `deploy/EC2.md` puts the bucket in `ap-south-1` (Mumbai), a different region from the server (Sydney). Production's actual bucket is unverified |
| Restore check | `deploy/verify-backup.sh` weekly (Sunday 03:30 UTC): restores the newest local dump **and** the newest S3 copy into a throwaway Postgres with no network; checks every migration, MATRIX's tables and their rows, and that uploads unpack | — | Health check alerts after 8 days without a check, or on any failure |
| **Not backed up: `.env`** (database password, admin and worker tokens, API keys, the Telegram bot token, the Google OAuth secret) | — | — | **Keep a copy in a password manager.** Without it a new server can still restore the data, but every key must be issued again |
| Not needed | Caddy's certificates (issued again on start), Docker images (built from Git) | — | — |

## 3. Measured on test stacks (24 December 2026)

All of this ran on throwaway Docker stacks on the development machine, with MATRIX at `final-release`, migration 39. **Production was not touched.**

| Step | Small database (11 MB, the operations suite's data) |
|---|---|
| `deploy/backup.sh`: dump, read-back, uploads archive | 2.6 s and 7.2 s (two runs) |
| `deploy/verify-backup.sh <dump>`: a throwaway Postgres, `pg_restore`, migrations, tables, row counts, uploads | 14.0 s and 48.9 s (the machine was busier the second time) |
| **A new server from the dump alone**: an empty stack's database up | 12.5 s |
| … `pg_restore --no-owner --exit-on-error` | 3.0 s |
| … the API started on the restored database, uploads unpacked, `/api/health` ok | 13.1 s |
| … **total, empty stack to a healthy MATRIX** | **28.6 s** |
| Row counts after the restore (users, submissions, runs, jobs, migration version) | **Identical** |

Larger database: §3.1.

**Backup failure paths,** `scripts/backup-e2e.mjs`, 23/23 on 24 December:
- a dump that doesn't read back;
- a truncated S3 copy;
- an S3 copy that isn't a MATRIX backup;
- half an S3 copy;
- a missing `s3:ListBucket` (FX-31).

Each is refused and recorded, never counted as a success. S3 is played by a stand-in `aws` command.

### 3.1 Larger database

The same steps on a fresh test stack with 100,000 rows of about 5 KB of random hex text added, standing in for crawled job descriptions. The database was 584 MB. A 5–10 student beta will be far smaller.

| Step | Time |
|---|---|
| `deploy/backup.sh` | 78.9 s, giving a 293 MB dump |
| `deploy/verify-backup.sh <dump>` | 140.3 s |
| A new server: empty database up | 16.8 s |
| … `pg_restore --exit-on-error` | 103.2 s |
| … API up on the restored database, uploads unpacked, health ok | 10.0 s |
| … **total, empty stack to a healthy MATRIX** | **130.1 s** |
| MATRIX's row counts after the restore | Identical. The filler table wasn't counted separately; `pg_restore --exit-on-error` finished without an error |

On a t3.medium with gp3 storage, expect a similar order of magnitude. That is not measured: the real server is unreachable.

**What these numbers say about RTO.**
- Restoring MATRIX's data and code path takes minutes, even at 0.5 GB.
- The 1 h and 4 h objectives are set by the operator's reaction and the AWS steps, not by the restore.
- The reaction time depends on someone being alerted, which nothing does today (`MONITORING-AND-ALERTING.md`).

## 4. Gaps

| Gap | Severity | Fix | Who |
|---|---|---|---|
| Production has no proven backup, and its state is unknown | **Critical** | When access returns, before anything else: `deploy/backup.sh`, copy the dump off the server, `deploy/restore-test.sh` | Owner (access), then the runbook |
| The real S3 bucket, its lifecycle rule and the IAM role were never exercised. This release's backup needs `s3:ListBucket` and `s3:GetObject` too | High | Update the role (`deploy/EC2.md` §7), then `deploy/verify-backup.sh --from-s3` on the server | Owner |
| `.env` exists only on the server and the laptop | High | Password-manager copy | Owner |
| No point-in-time recovery: anything written since 02:30 UTC is lost with the database | Medium (beta) | Accept for 5–10 students. For a pilot: WAL archiving (e.g. `wal-g` to S3) or RDS with PITR | Later |
| A full server rebuild has never been rehearsed on AWS | Medium | Once, before a paid pilot: launch a second instance from `deploy/EC2.md`, restore the newest S3 dump, time it, then terminate it | Owner |
| Backups aren't encrypted by MATRIX; they rely on S3's server-side encryption and the bucket's private access | Low | Acceptable with Block Public Access on. Client-side encryption (`age`/`gpg`) if the threat model changes | Later |

## 5. Restore runbook (same server)

```bash
cd ~/matrix
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker'
./deploy/backup.sh                           # one more backup of the state you are replacing
dc stop api worker
dc exec -T db psql -U matrix -d postgres -c "DROP DATABASE matrix" -c "CREATE DATABASE matrix OWNER matrix"
dc exec -T db pg_restore -U matrix -d matrix --no-owner --exit-on-error < ~/backups/db-<stamp>.dump
dc up -d api worker
dc exec -T api tar -C /data -xzf - < ~/backups/uploads-<stamp>.tgz
curl -fsS https://matrix.ayushships.in/api/health
```

From S3 (server lost): `aws s3 cp s3://<bucket>/db/db-<stamp>.dump ~/backups/` and the matching `uploads/` file, on a new instance set up with `deploy/EC2.md`, with the same `.env`. Then the commands above.
