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

Then lock the file: `chmod 600 .env`.

> **Telegram:** only one place may run the bot. Once the server runs it,
> stop the local stack on your laptop, or give the laptop a second test bot
> from @BotFather. Two servers with one token take each other's messages.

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

Open `https://<your-domain>` and sign up. The first jobs arrive from the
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
   { "Version": "2012-10-17", "Statement": [{ "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::matrix-backups-<you>/*" }] }
   ```
3. **On the server:**
   ```bash
   sudo snap install aws-cli --classic
   echo "BACKUP_BUCKET=matrix-backups-<you>" >> .env
   chmod +x deploy/backup.sh && ./deploy/backup.sh      # try it once
   (crontab -l 2>/dev/null; echo "30 2 * * * $HOME/matrix/deploy/backup.sh >> $HOME/backup.log 2>&1") | crontab -
   ```

**Restore** (test this once before launch):

```bash
dc exec -T db pg_restore -U matrix -d matrix --clean --if-exists < ~/backups/db-<stamp>.dump
dc exec -T api tar -C /data -xzf - < ~/backups/uploads-<stamp>.tgz
```

## 8. After launch

- **Uptime alert.** Add `https://<your-domain>/api/health` to a free monitor
  such as UptimeRobot, so you hear when it's down.
- **Admin numbers.** Run:
  ```bash
  curl -H "x-admin-token: <ADMIN_TOKEN>" "https://<your-domain>/api/admin/metrics?days=7"
  ```
  It shows how many applications were started, sent, and stuck, and where.
- **Browser extension.** Users enter `https://<your-domain>` as the MATRIX
  address.
- **Cost.** A t3.medium in Mumbai, 30 GB of disk and the Elastic IP come to
  roughly US$40 a month on demand. Check the AWS Pricing Calculator; a 1-year
  Savings Plan costs about a third less.

## If something goes wrong

| Problem | Fix |
|---|---|
| No HTTPS certificate | The DNS A record doesn't point at the Elastic IP yet, or port 80 is closed. Check `dc logs web`. |
| `set POSTGRES_PASSWORD in .env` | `.env` is missing or not next to `docker-compose.yml`. |
| Build killed / out of memory | The swap from step 2 is missing (`free -h`). |
| "Fill it for me" doesn't appear | `WORKER_TOKEN` is shorter than 32 characters, or the worker isn't running (`dc ps`, `dc logs worker`). |
| Telegram replies missing or doubled | Another machine runs the same bot token. |
