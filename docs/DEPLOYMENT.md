# Deploying AlphaTrade for free

Two ways to put AlphaTrade online at no cost, from quickest to most complete.

| | Option A: demo on Vercel | Option B: full live system |
|---|---|---|
| What runs | The dashboard and homepage on built-in sample data | Live NSE prices, AI models trading, workers, database, everything |
| Time | About 5 minutes | About 1 to 2 hours |
| Cost | Free (Vercel Hobby) | Free (Oracle Cloud Always Free VM, Vercel Hobby, DuckDNS). Model API calls are billed by Anthropic and OpenRouter if you add keys |
| Good for | A portfolio link, LinkedIn, sharing screenshots | Showing the real system working in interviews |

Free tiers change. The limits below were checked in December 2026; confirm them on each provider's pricing page before you rely on them.

## Why not "all managed free tiers"?

The backend runs workers that act every minute, all day. That rules out most free platforms:

- **Serverless Postgres free plans** (Neon, for example) give a monthly compute allowance that assumes the database sleeps when idle. AlphaTrade's workers query it every minute, so it never sleeps and the allowance runs out within days.
- **Free web services that sleep** (Render's free tier spins down after 15 minutes without traffic) stop the workers, so models stop trading and prices stop updating.
- **Free managed Redis** often loses data on restart (Render's free Key Value), which wipes the job schedules, or caps the number of commands, which BullMQ uses up quickly.

One small always-on VM running the whole stack with Docker avoids all three problems, and Oracle Cloud's Always Free tier provides one.

---

## Option A: dashboard demo on Vercel (5 minutes)

The frontend falls back to built-in sample data when no backend is configured, so it runs on its own: the 3D homepage, leaderboard, markets, model pages, screener, options builder and a sample backtest all work.

1. Sign in at [vercel.com](https://vercel.com) with your GitHub account (the Hobby plan is free).
2. Click **Add New… → Project** and import the `AlphaTrade` repository.
3. In **Configure Project**:
   - **Root Directory:** click **Edit** and choose `frontend`.
   - **Framework Preset:** Next.js (detected automatically).
   - **Environment Variables:** add none. Without `BACKEND_URL` the app uses sample data.
4. Click **Deploy**. After a couple of minutes you get a URL like `https://alphatrade-yourname.vercel.app`.
5. Optional: **Settings → Domains** to pick a nicer `*.vercel.app` name or add your own domain.

Every push to `main` redeploys automatically. The footer of the homepage says it is showing the sample season.

---

## Option B: the full live system

```
Browser ──► Vercel (Next.js frontend) ──HTTPS──► Oracle VM: Caddy (auto TLS) ──► api ──► Postgres, Redis
                                                                         worker ──┘   (all in Docker)
```

The VM runs Postgres, Redis, the API, the workers and the Caddy gateway from `docker-compose.prod.yml` plus `docker-compose.cloud.yml`. Vercel serves the frontend. Caddy gets a free Let's Encrypt certificate, which matters because a browser on an `https://` Vercel page refuses to open an `http://` event stream.

### B1. Create the free VM (Oracle Cloud)

1. Sign up at [cloud.oracle.com/free](https://cloud.oracle.com/free). A card is required for identity verification; Always Free resources are not charged. Pick a home region close to India (Mumbai or Hyderabad) for lower latency to NSE data. The home region can't be changed later.
2. Go to **Compute → Instances → Create instance**.
   - **Image:** Canonical Ubuntu 24.04.
   - **Shape:** click **Change shape → Ampere → VM.Standard.A1.Flex**. Choose 2 OCPUs and 12 GB of memory, which is within the Always Free allowance (Oracle reportedly reduced it from 4 OCPUs/24 GB in mid-2026; use whatever the console marks as "Always Free-eligible").
   - **Networking:** keep the default new VCN and public subnet, with **Assign a public IPv4 address** checked.
   - **SSH keys:** choose **Generate a key pair for me** and download the private key, or paste your own public key.
   - Boot volume: the default (about 50 GB) is plenty.
3. Click **Create**. If you get "Out of host capacity", try another availability domain or try again later; free ARM capacity is sometimes exhausted.
4. Copy the instance's **Public IP address**.

**Open ports 80 and 443 in Oracle's network:**

5. On the instance page, click the subnet, then its **Security List** → **Add Ingress Rules**. Add two rules with source CIDR `0.0.0.0/0`, IP protocol TCP, destination ports `80` and `443`.

**No Oracle account?** Any Linux VM with 2 GB of RAM or more works the same way (a ₹300–400/month VPS, or a cloud trial credit). Google Cloud's always-free e2-micro has only 1 GB of RAM, which is too tight for Postgres, Redis and two Node processes.

### B2. Get a free domain name (DuckDNS)

Let's Encrypt needs a hostname, not a bare IP.

1. Go to [duckdns.org](https://www.duckdns.org) and sign in with GitHub or Google.
2. Create a subdomain, for example `alphatrade-api` → `alphatrade-api.duckdns.org`.
3. Put the VM's public IP in the **current ip** field and click **update ip**.
4. Check it from your computer: `nslookup alphatrade-api.duckdns.org` should print the VM's IP.

### B3. Prepare the VM

SSH in (replace the key path and IP):

```bash
chmod 600 ~/Downloads/ssh-key.key
ssh -i ~/Downloads/ssh-key.key ubuntu@<PUBLIC_IP>
```

On the VM:

```bash
# Ubuntu images on Oracle block ports with iptables even after the security list allows them.
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save

# Docker and the Compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
exit   # log out and back in so the docker group applies
```

SSH in again, then:

```bash
docker --version && docker compose version   # Compose 2.24 or newer is needed for docker-compose.cloud.yml

# Optional but recommended: 2 GB of swap as a safety margin
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

git clone https://github.com/<your-github-user>/AlphaTrade.git
cd AlphaTrade
```

### B4. Configure secrets

Generate two random secrets (run twice):

```bash
openssl rand -hex 24
```

Create `.env` in the repository root (used by Compose):

```bash
cp .env.example .env
nano .env
```

```ini
POSTGRES_PASSWORD=<first random value>
ADMIN_TOKEN=<second random value>
PUBLIC_API_URL=https://alphatrade-api.duckdns.org
API_DOMAIN=alphatrade-api.duckdns.org
```

Create `backend/.env.production` (read by the api and worker containers):

```bash
cp backend/.env.production.example backend/.env.production
nano backend/.env.production
```

```ini
ADMIN_TOKEN=<same second random value>
# Your Vercel URL from step B6. Add it now if you know it; you can edit it later.
CORS_ORIGINS=https://alphatrade-yourname.vercel.app
# At least one of these makes the AI models trade. Without keys only the rule-based baseline runs.
ANTHROPIC_API_KEY=
OPENROUTER_API_KEY=
LOG_LEVEL=info
DATABASE_POOL_SIZE=10
AGENT_CONCURRENCY=4
```

Model calls cost money with the providers (each model decides every 5 minutes during market hours). To keep costs down, raise a model's interval or disable models on the Settings page, or start with only the free rule-based baseline.

### B5. Start the backend

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.cloud.yml up -d --build db redis migrate api worker gateway
```

The first build takes several minutes on ARM. Then:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.cloud.yml ps        # migrate should show "exited (0)", the rest "running"
docker compose -f docker-compose.prod.yml -f docker-compose.cloud.yml logs -f gateway   # watch Caddy obtain the certificate
curl https://alphatrade-api.duckdns.org/api/ready                               # {"ok":true,...}
```

On first boot the backend seeds the instruments and models and backfills a year of daily candles in the background. Open `https://alphatrade-api.duckdns.org/api/docs` for the interactive API reference.

### B6. Deploy the frontend on Vercel

Same as Option A, but with environment variables (Project → **Settings → Environment Variables**, for Production):

| Name | Value |
|---|---|
| `BACKEND_URL` | `https://alphatrade-api.duckdns.org` |
| `NEXT_PUBLIC_BACKEND_URL` | `https://alphatrade-api.duckdns.org` |
| `ADMIN_TOKEN` | the same admin token, **only if** you want the dashboard's admin controls to work (see below) |

`NEXT_PUBLIC_*` values are baked in at build time, so redeploy after changing them (**Deployments → … → Redeploy**).

Then make sure the backend allows the Vercel origin: on the VM, set `CORS_ORIGINS` in `backend/.env.production` to your exact Vercel URL (comma-separate several) and restart:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.cloud.yml up -d api worker
```

Open the Vercel URL: the topbar shows the live connection, and market data fills in during NSE hours.

**About `ADMIN_TOKEN` on a public site.** Anyone who can open the dashboard can use its admin controls (kill switch, settings, running backtests) through the Next.js proxy. For a public portfolio link, leave `ADMIN_TOKEN` **unset on Vercel**: the dashboard is then read-only, and you run admin actions from your own machine:

```bash
curl -X POST https://alphatrade-api.duckdns.org/api/admin/backtests \
  -H "Authorization: Bearer <ADMIN_TOKEN>" -H "Content-Type: application/json" \
  -d '{"strategy":"ema-crossover","symbols":["RELIANCE","TCS","INFY"],"from":"2026-01-01"}'
```

### B7. Day-2 operations

| Task | Command (on the VM, in `~/AlphaTrade`) |
|---|---|
| Shorthand for the commands below | `alias dc='docker compose -f docker-compose.prod.yml -f docker-compose.cloud.yml'` |
| Deploy a new version | `git pull && dc up -d --build migrate api worker gateway` |
| Logs | `dc logs -f api worker` |
| Scale out | `dc up -d --scale api=2 --scale worker=2` (Caddy picks up new replicas by itself) |
| Pause all trading | `curl -X POST https://<API_DOMAIN>/api/admin/kill-switch -H "Authorization: Bearer <ADMIN_TOKEN>" -H "Content-Type: application/json" -d '{"paused":true}'` |
| Back up the database | `dc exec -T db pg_dump -U alphatrade alphatrade \| gzip > backup-$(date +%F).sql.gz` |
| Dashboards (Grafana, Prometheus) | `dc --profile observability up -d prometheus grafana`, then tunnel instead of opening ports: `ssh -i <key> -L 3001:localhost:3001 ubuntu@<PUBLIC_IP>` and browse `http://localhost:3001` |
| Restart after a VM reboot | Nothing to do: every service has `restart: unless-stopped` |

Back up regularly: Always Free storage is not replicated. A nightly cron entry with the `pg_dump` line above, copied off the VM, is enough.

### Troubleshooting

| Symptom | Fix |
|---|---|
| `curl https://<API_DOMAIN>` times out | Ports 80/443 are blocked: check the security list ingress rules (B1 step 5) and the iptables commands (B3) |
| Caddy logs show certificate errors | DuckDNS must point at the VM's current IP; Let's Encrypt must reach port 80. Fix both, then `dc restart gateway` |
| The dashboard shows sample data | `BACKEND_URL` is missing on Vercel, or you didn't redeploy after adding it |
| Browser console shows a CORS error | `CORS_ORIGINS` doesn't exactly match the Vercel URL (scheme included, no trailing slash) |
| Live indicator says offline | `NEXT_PUBLIC_BACKEND_URL` must be the `https://` API URL; redeploy after changing it |
| `migrate` exited with an error | `dc logs migrate`; usually a wrong `POSTGRES_PASSWORD` after the volume was first created with another one |
| Models never trade | Outside NSE hours (09:15–15:30 IST, weekdays) nothing trades by design. Check `/api/models`: `available: false` means no API key |
| Out of memory during the build | Add the swap file (B3), or build with `dc build api` before starting the rest |
