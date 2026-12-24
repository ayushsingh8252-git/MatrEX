# Production recovery report

**Status: NOT RECOVERED. Blocked on owner access.** Nothing on the server was changed, restarted or touched. Every check below was read-only, from outside.

## 1. What was checked (23 December 2026, 18:01 UTC)

| Check | Result |
|---|---|
| DNS `matrix.ayushships.in` (1.1.1.1 and 8.8.8.8) | A → `54.252.179.150`; no AAAA. Nameservers `ns03/ns04.domaincontrol.com` (GoDaddy). DNS is intact |
| Whose address it is | `54.252.0.0/16` is in AWS's published EC2 ranges for **ap-southeast-2 (Sydney)** |
| TCP 22, 80, 443 | **No answer** after 8 s each. A timeout, not a refusal: packets are dropped on the way |
| HTTPS `/api/health` | Connection timed out (15 s) |
| ICMP | 100% loss. Not conclusive: EC2 security groups usually drop ping |
| Earlier, the same day | Timed out at 04:00 and 15:02 UTC, from this machine and from an outside fetcher |
| AWS credentials on this machine | `aws sts get-caller-identity` → `InvalidClientTokenId`. The key in `~/.aws/credentials` (default profile, region us-east-1) is revoked or wrong. **Not used further** |
| **Re-checked 24 December, 05:59 UTC** | DNS unchanged (`54.252.179.150`). TCP 443, 80 and 22: no answer. HTTPS: no connection. `~/.aws/credentials` unchanged since May 2026 and still `InvalidClientTokenId`. **Down for at least 26 hours** (first seen 04:00 UTC on 23 December) |
| **Re-checked 24 December, 17:21 UTC** | DNS unchanged. TCP 443, 80 and 22: no answer. HTTPS: timed out after 10 s. `~/.aws` files unchanged (23 May 2026), so not used. **Down for at least 37 hours** |

There is no Redis or Celery to recover. MATRIX's production stack is:
- `db` (Postgres 17);
- `api` (Rust, which also runs the scheduled jobs: crawl, alerts, follow-ups, retention, the run sweeper);
- `worker` (Node/Playwright cloud browser);
- `web` (Caddy: the site, TLS and the reverse proxy);
- host cron for the health check, backups and the backup check (`deploy/install-ops-cron.sh`).

## 2. Root cause

**Unknown, and it can't be known from outside.** With 80 and 443 open to everyone (`deploy/EC2.md`), every port timing out means one of:

1. **The instance is stopped, stopping or impaired** (failed status checks). This is the most common cause.
2. **The Elastic IP was disassociated or released.** Packets to a free EIP are dropped.
3. **The security group or network ACL changed**, or the route table lost its internet gateway.
4. **The instance runs but the host's firewall or network stack is wedged**, for example a full disk that brought down Docker networking. Caddy would then not answer either.

SSH is open to "My IP" only (`deploy/EC2.md`). A change of home IP would explain SSH failing, but not 80/443 failing too.

**Evidence that the instance may still be running:**
- The configured Groq key's quota was at 0 at 18:10 UTC, with `reset-requests: 24h0m0s`, which means a request had just been spent.
- No container on this machine holds that key while running.
- Production uses the same key (`deploy/EC2.md`: "the same keys as on your laptop").
- A running instance that lost only inbound reachability (cause 2 or 3) would still have outbound internet, and could keep spending the key through queued runs, Telegram or the scheduler.

- **24 December, 05:57 UTC.** This machine had been off since about 19:00 UTC. In those 11 hours the key would have refilled about 49 requests. One tiny request found exactly one left: after it, 0 of 100, `reset-requests: 24h0m0s`. **Something outside this machine spent about 48 requests overnight, at roughly the refill rate.** That is steady use, as a running production with students, the Telegram bot or a loop would cause. So would a leaked key.

This is a hypothesis, not a finding.

## 3. What the owner must do or give

**Option A, the console (fastest, no credentials shared):** in the AWS console, **ap-southeast-2**, go to EC2 → Instances and look at:
1. Instance state, and Status checks (2/2?). If stopped: Start. If impaired: Actions → Monitor and troubleshoot → Get system log, and Get instance screenshot.
2. Elastic IPs: is `54.252.179.150` still allocated and associated with this instance?
3. Security group, inbound: 80 and 443 from `0.0.0.0/0`; 22 from your current IP.
4. VPC → Route tables: the subnet's route `0.0.0.0/0` → an internet gateway. Network ACLs: default allow.
5. Once in: `df -h`, `free -h`, `docker compose ps`, `git rev-parse --short HEAD`. Then **take a backup before anything else** (runbook §1).

**Option B, credentials for this machine.** Give an IAM user or role for this work, without pasting keys into chat. Configure it with `aws configure --profile matrix-ops`, then tell me the profile name.
- **Read-only diagnosis:** `ec2:DescribeInstances`, `ec2:DescribeInstanceStatus`, `ec2:DescribeAddresses`, `ec2:DescribeSecurityGroups`, `ec2:DescribeNetworkAcls`, `ec2:DescribeRouteTables`, `ec2:DescribeVolumes`, `ec2:GetConsoleOutput`, `ec2:GetConsoleScreenshot`, `cloudwatch:GetMetricData`.
- **Getting in without SSH:** `ssm:StartSession` and `ssm:DescribeInstanceInformation`. This only works if the instance has the SSM agent and the `AmazonSSMManagedInstanceCore` role. Otherwise use `ec2-instance-connect:SendSSHPublicKey`.
- **Recovery actions, each only with your explicit go-ahead:**
  - `ec2:StartInstances` and `ec2:RebootInstances`;
  - `ec2:AssociateAddress`;
  - `ec2:AuthorizeSecurityGroupIngress`, scoped to this instance's security group.
- **Backups:** `s3:ListBucket` and `s3:GetObject` on `BACKUP_BUCKET`.

**Option C: SSH.** Add your current IP to the security group's port 22 rule, and tell me the key file to use.

## 4. Recovery plan, once access exists

Nothing here runs without your go-ahead for that step:
1. Diagnose: state, status checks, EIP, security group, console log.
2. Restore reachability with the smallest change: start, re-associate the EIP, or fix the rule. **No network rule is changed blindly.**
3. Once in:
   - `docker compose ps`;
   - `df -h` and `free -h`;
   - `docker compose logs --tail 200 api web worker`;
   - `psql -c "SELECT max(version), bool_and(success) FROM _sqlx_migrations"`, which should give `30|t`;
   - row counts of `users`, `applications` and `submissions`, kept for the data-integrity check after deploying.
4. Take a backup and prove it: `deploy/backup.sh`, then `deploy/restore-test.sh`. Copy the dump off the server.
5. **Only then** follow `FINAL-DEPLOYMENT-RUNBOOK.md`.
6. Add the outside uptime monitor (`MONITORING-AND-ALERTING.md`) before inviting anyone.

## 5. Service health

Not known: database, worker, scheduled jobs, disk, memory and CPU could not be inspected. The last inspection was on 19 December 2026, at commit `3b40888` with migrations 1–30, and found no backup cron, no alerting and SMTP off.

## 6. Remaining issues

- Nobody noticed the outage: there is no outside monitor.
- This machine's AWS credentials are invalid; rotate or delete them (`~/.aws/credentials`).
- Production shares the laptop's Groq key. Give it its own key when rotating (`AI-PRODUCTION-READINESS.md`).
