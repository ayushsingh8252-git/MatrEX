# Running MATRIX on AWS EC2

One server runs everything with Docker:
- **web**: Caddy, which serves the website and gets the HTTPS certificate;
- **api**: the Rust API;
- **db**: PostgreSQL;
- **worker**: the cloud browser.

Only ports 80 and 443 are open to the internet. The database and the API
aren't.

## 1. Create the server

In the AWS console:

**Region.** Asia Pacific (Mumbai), `ap-south-1`: close to users in India, and
the data stays in India.

**EC2 → Launch instance:**
- **AMI:** Ubuntu Server 24.04 LTS (x86_64).
- **Instance type:** `t3.medium` (2 vCPU, 4 GB). This is the minimum: the
  browser and the Rust build need the memory. Move to `t3.large` when many
  people apply at once.
- **Key pair:** create one and keep the `.pem` file safe.
- **Storage:** 30 GB gp3, with **Encrypted** ticked (the data protection law
  expects encryption at rest).
- **Security group** (inbound):

  | Type | Port | Source |
  |---|---|---|
  | SSH | 22 | **My IP** only |
  | HTTP | 80 | Anywhere (Let's Encrypt and the redirect to HTTPS) |
  | HTTPS | 443 | Anywhere |
  | Custom UDP | 443 | Anywhere (HTTP/3, optional) |

**Elastic IP.** EC2 → Elastic IPs → Allocate → Associate with the instance.
The address then survives restarts.

**DNS.** At your domain registrar, add an **A record**, for example
`matrix.yourdomain.com`, pointing to the Elastic IP. Wait until
`nslookup matrix.yourdomain.com` shows it.

## 2. Prepare the server

```bash
ssh -i matrix.pem ubuntu@<elastic-ip>

# Docker and Compose
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && newgrp docker

# 4 GB swap, so the Rust build doesn't run out of memory
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Security updates install themselves
sudo apt-get update && sudo apt-get install -y unattended-upgrades git
```

## 3. Get the code

If the GitHub repository is private, give the server read-only access:

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 && cat ~/.ssh/id_ed25519.pub
```

On GitHub, open the repository's **Settings → Deploy keys → Add deploy key**,
paste the key and leave write access off. Then:

```bash
git clone git@github.com:<you>/<repo>.git ~/matrix && cd ~/matrix
```

## 4. Fill in `.env`

```bash
cp deploy/.env.production.example .env
nano .env
```

- **DOMAIN**: the name from step 1, without `https://`.
- **POSTGRES_PASSWORD, WORKER_TOKEN, ADMIN_TOKEN**: make each one with
  `openssl rand -hex 32`. Set POSTGRES_PASSWORD before the first start:
  Postgres keeps the password it was first created with.
- **GROQ_API_KEY, GEMINI_API_KEY**: the same keys as on your laptop. Use a
  **paid** Gemini tier for real users.
- **TELEGRAM_BOT_TOKEN and TELEGRAM_BOT_USERNAME**: see the warning below.
- **GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET**: for "Continue with Google";
  see the next section. Leave them empty to offer email sign-in only.

Then lock the file: `chmod 600 .env`.

> **Telegram:** only one place may run the bot. Once the server runs it,
> stop the local stack on your laptop, or give the laptop a second test bot
> from @BotFather. Two servers with one token take each other's messages.

### Google sign-in

In the [Google Cloud console](https://console.cloud.google.com/):

1. **Create a project** (or pick one), for example "MATRIX".
2. **Google Auth Platform → Branding** (older consoles call it the OAuth consent screen):
   app name "MATRIX", your support email, and under **Authorised domains**
   your domain (for `jobs.example.com`, add `example.com`). Leave the logo
   out for now: with a logo, Google must verify the app first, and that
   needs a home page and a privacy policy page on your domain. MATRIX
   doesn't have a privacy policy page yet, and the DPDP notice needs one too.
3. **Audience:** user type **External**. Click **Publish app** so anyone can
   sign in. While it is "Testing", only the test users you list can.
   MATRIX asks only for `openid`, `email` and `profile`, which need no
   review by Google.
4. **Clients → Create client:** type **Web application**.
   - Authorised JavaScript origins: `https://<your-domain>`
   - Authorised redirect URIs: `https://<your-domain>/api/auth/google/callback`
     (exactly this, with `https` and no slash at the end)
5. Copy the **Client ID** and **Client secret** into `.env` as
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

After the start, `https://<your-domain>/api/auth/providers` shows
`"google":true`, and the login page shows **Continue with Google**. If Google
shows `redirect_uri_mismatch`, the redirect URI in step 4 doesn't match
`https://<DOMAIN>/api/auth/google/callback` exactly.

How accounts work: a new Google user gets a new account. If someone already
has an email-and-password account with the same address, signing in with
Google links the two. That account's password is then removed and its other
sessions are signed out, because MATRIX doesn't verify email addresses at
sign-up and Google does. Accounts without a password delete themselves by
typing DELETE in Settings.

## 5. Start

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker up -d --build
```

The first build takes about 10–15 minutes on a t3.medium; later builds are
faster. Then check:

```bash
curl https://<your-domain>/api/health          # {"status":"ok",...}
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f api
```

The log should show `AI text on (Groq…)`, `AI vision on (Gemini…)`,
`cloud browser worker API on`, and `telegram: bot @… connected`.

Open `https://<your-domain>` and sign up (with Google too, if you set it
up). The first jobs arrive from the
career-page crawl about a minute after the start, then every 6 hours.

To save typing, add this alias:

```bash
echo "alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile worker'" >> ~/.bashrc && source ~/.bashrc
```

## 6. Update to a new version

```bash
cd ~/matrix && git pull && dc up -d --build
```

Database changes (migrations) are applied automatically when the API starts.

## 7. Backups

1. **S3 bucket.** Create one in `ap-south-1`, for example `matrix-backups-<you>`.
   Leave **Block all public access** on. Add a lifecycle rule that deletes
   objects after 30 days.
2. **IAM role.** Create a role for EC2 with this policy, then attach it to the
   instance (EC2 → Actions → Security → Modify IAM role):
   ```json
   { "Version": "2012-10-17", "Statement": [
     { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::matrix-backups-<you>/*" },
     { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::matrix-backups-<you>" }
   ] }
   ```
   `backup.sh` reads each upload back to check its size (`s3:ListBucket`), and
   `verify-backup.sh` downloads and restores the newest copy every week
   (`s3:GetObject`). There is no `s3:DeleteObject`: the server can't delete
   backups; the bucket's lifecycle rule does. Turn on **versioning** for the
   bucket too, so an overwrite can't destroy a backup.
3. **On the server:**
   ```bash
   sudo snap install aws-cli --classic
   echo "BACKUP_BUCKET=matrix-backups-<you>" >> .env
   ./deploy/backup.sh               # try it once: "backup … done (… bytes database, … bytes uploads, copied to S3)"
   ./deploy/verify-backup.sh        # restores that dump into a throwaway Postgres and checks it
   ./deploy/healthcheck.sh --dry-run  # what the 5-minute check would report, changing nothing
   ./deploy/install-ops-cron.sh     # nightly backup 02:30 UTC, weekly verify (Sun 03:30), health check every 5 min
   ```
   The scripts log to `~/matrix-ops.log`. `backup.sh` writes `~/backups/last-success`
   and `verify-backup.sh` `last-verified` (or `last-verify-failed`);
   `healthcheck.sh` alerts when a backup is over 26 hours old, a
   verification is over 8 days old or failed, the disk is over 85% full, a
   container is unhealthy, or `/api/health` doesn't answer. Alerts go to
   `ALERT_WEBHOOK_URL` and/or `ALERT_TELEGRAM_CHAT_ID` (step 8).

**Restore** (test this once before launch):

```bash
dc exec -T db pg_restore -U matrix -d matrix --clean --if-exists < ~/backups/db-<stamp>.dump
dc exec -T api tar -C /data -xzf - < ~/backups/uploads-<stamp>.tgz
```

## 8. After launch

- **Alerts.** Set `ALERT_WEBHOOK_URL` (a Slack, Discord or ntfy webhook) and/or
  `ALERT_TELEGRAM_CHAT_ID` in `.env`, `dc up -d api`, then check delivery:
  ```bash
  curl -X POST -H "x-admin-token: <ADMIN_TOKEN>" "https://<your-domain>/api/admin/alerts/test"
  ```
  It answers which channels delivered. The API alerts on its own problems
  (database, cloud browser, stuck runs, unknown submissions); `healthcheck.sh`
  covers what the API can't see (the API itself down, disk, backups).
- **Uptime alert.** Also add `https://<your-domain>/api/health` to a free monitor
  such as UptimeRobot, so you hear when the whole server is down.
- **Closed beta.** Set `SIGNUP_ALLOWED_EMAILS` to the invited students'
  emails (or `@their-college.edu`), then `dc up -d api`. Anyone else is told
  MATRIX is in a closed beta.
- **Feedback.** Students write from Settings or the sidebar; each message
  sends an alert (without its content). Read and answer them:
  ```bash
  curl -H "x-admin-token: <ADMIN_TOKEN>" "https://<your-domain>/api/admin/feedback?status=new"
  curl -X PATCH -H "x-admin-token: <ADMIN_TOKEN>" -H "content-type: application/json" \
    -d '{"status":"resolved","reply":"Fixed, thanks"}' "https://<your-domain>/api/admin/feedback/<id>"
  ```
- **Admin numbers.** Run:
  ```bash
  curl -H "x-admin-token: <ADMIN_TOKEN>" "https://<your-domain>/api/admin/metrics?days=7"
  ```
  It shows how many accounts there are (by sign-up method), sign-ups and
  logins (password or Google), and how many applications were started,
  sent, and stuck, and where. The landing and login pages show the real
  number of people who joined (from `/api/stats`), and nothing until the first
  person signs up.
- **Browser extension.** Users enter `https://<your-domain>` as the MATRIX
  address.
- **Cost.** A t3.medium in Mumbai, 30 GB of disk and the Elastic IP come to
  roughly US$40 a month on demand. Check the AWS Pricing Calculator; a 1-year
  Savings Plan costs about a third less.

## If something goes wrong

| Problem | Fix |
|---|---|
| `redirect_uri_mismatch` from Google | The redirect URI in the Google client must be exactly `https://<DOMAIN>/api/auth/google/callback`. |
| "Google sign-in isn't set up" on the login page | `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is empty. Set both, then `dc up -d api`. |
| No HTTPS certificate | The DNS A record doesn't point at the Elastic IP yet, or port 80 is closed. Check `dc logs web`. |
| `set POSTGRES_PASSWORD in .env` | `.env` is missing or not next to `docker-compose.yml`. |
| Build killed / out of memory | The swap from step 2 is missing (`free -h`). |
| "Fill it for me" doesn't appear | `WORKER_TOKEN` is shorter than 32 characters, or the worker isn't running (`dc ps`, `dc logs worker`). |
| Telegram replies missing or doubled | Another machine runs the same bot token. |
