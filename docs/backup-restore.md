# Nightly database copy (Cloudflare) and restore

Supabase's free plan keeps **no backups**. `tools/cloud-backup` makes one every night at Cloudflare, with no PC involved,
**restores it in a throwaway database to prove it works**, locks it with your key and keeps it. The older PC-based scripts
(`tools/self-host/*backup*.ps1`, `restore-test.ps1`; never run) remain as an alternative.

> **Status: running at Cloudflare since 2026-12-24.** The first copy of the live database (19:26 UTC, 1.5 MB) arrived with "Restore tested: yes".
> The owner opened it with their key on 2026-12-25 (step 4). The database address uses `aws-0-us-east-1.pooler.supabase.com` (`aws-1` is wrong for this project).

## Your part (4 steps)

**1. Make your key.** In Windows PowerShell run `winget install FiloSottile.age`, close and reopen PowerShell, then:
```powershell
age-keygen -o "$HOME\printio-backup-key.txt"
```
Send us the **Public key** it prints (`age1...`, very long). **Never send the file.** Keep two copies of the file (password
manager, and a USB stick or paper). **If it is lost, every copy is useless and nobody can recover it.**

**2. Tell us the email address** that should get the alerts.

**3. Give setup access to Cloudflare.** Cloudflare dashboard -> **Manage Account -> Account API Tokens** -> **Create
Token** -> custom token, with these three **Account** permissions and nothing else, for this account only, expiring in a
week: **Workers Scripts: Edit**, **Containers: Edit**, **Workers R2 Storage: Edit**. Put the token and the Account ID where
we tell you (a secret field, **not the chat**). If the R2 page in the dashboard asks you to turn R2 on, do that once too.

We then set everything up. The first copy is made the following night and you get the email **"first copy saved ...
Restore tested: yes"**.

**4. Prove your key opens it** (then, and every few months). Cloudflare -> **R2 -> printio-backups -> daily/** ->
download the newest `.tar.age` file (leave it in Downloads). In PowerShell:
```powershell
cd $HOME; $f = (gci Downloads\*.tar.age | sort LastWriteTime | select -Last 1).Name; cmd /c "age -d -i printio-backup-key.txt Downloads\$f | tar -tvf -"
```
Good: it lists `db.dump`, `extensions.sql`, `extras.sql`, `counts.tsv`. It only lists; nothing is unpacked or saved. An
error such as `no identity matched` means this key does not open this copy: tell us. Then delete the download.

After that there is nothing to do. **If the Sunday "all good" email stops coming, tell us.**

---

# Details

## How it works
At 07:17 UTC (about 3 am New York) a Worker starts a small Cloudflare Container. It runs `pg_dump`, restores that dump into
a Postgres inside the container and compares every table's row count, encrypts the file to your public key, and the Worker
stores it in a private R2 bucket. The Worker has no web address.

- **In the copy:** `public`, `private`, `auth` (people, password hashes, sign-in identities), `supabase_migrations`, the
  list of extensions, the storage bucket list and the storage/realtime security rules. **Not in it:** uploaded files (print
  jobs, the org fonts: keep the font originals) and Supabase dashboard settings (sign-in providers, addresses, email, keys).
- **Kept:** every night for 30 days (`daily/`), and the first good one of each month for a year (`monthly/`). A bucket
  lock stops anything, including a bug in the job, from deleting or overwriting them before that.
- **Checks each night:** the restore test; the expected tables are there and the main ones not empty; the file is not tiny,
  and neither it nor those tables have shrunk by half since the last good one. The result (`restore_tested`) and row counts
  are stored beside each file (`.counts.json`).
- **Email** when: a night fails; a copy fails a check, the restore test included (saved anyway, with `SUSPECT` in its
  name); six hours later there is still no good copy from the last day; the first copy is saved; and every Sunday.
  A deleted or broken Worker cannot email: that is what the missing Sunday email, or `HEARTBEAT_URL`, is for.

## The key
Cloudflare has only the public half, which locks but cannot open. Lost key with Supabase still fine: make a new one and set
`AGE_RECIPIENT`; new copies work, old ones stay unreadable. Stolen key: it is useless without access to the bucket too;
replace it the same way.

## Setup (done by us)
`tools/cloud-backup/setup.sh` creates the bucket with its delete rules (31 and 366 days) and locks (30 and 365 days),
deploys, and sets the Worker's secrets. It is safe to run again and prints no secret.

```bash
cd tools/cloud-backup
export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...   # from the secret store, not typed into a chat
AGE_RECIPIENT=age1... ALERT_EMAIL=... SUPABASE_POOLER_URL='postgresql://postgres.<ref>@<host>:5432/postgres' ./setup.sh
```
- `SUPABASE_POOLER_URL` is Supabase -> **Connect** -> **Session pooler**, without the password (none is needed).
- The script makes the database password itself; only Cloudflare keeps it. It writes `out/backup-login.sql`, which holds
  only a one-way SCRAM fingerprint of it: run that in Supabase's SQL editor. `--rotate-db-password` makes a new pair.
- Optional: `DB_CA_CERT_FILE` (Supabase -> Project Settings -> Database -> SSL certificate: the connection then also checks
  it is really Supabase), `HEARTBEAT_URL` (a ping address at a free monitor such as healthchecks.io).
- Email: the sender domain is already onboarded (`deployment.md` 2.5). On Workers Paid the alert address needs no
  verification (3,000 sends a month included).
- To run a backup at once instead of waiting: Worker -> **Settings -> Trigger events**, add a Cron Trigger about 20 minutes
  ahead (UTC), and delete it afterwards.
- Afterwards, delete the API token.

**What the machine running it needs:** Node 22+, Docker, and outbound HTTPS to `api.cloudflare.com`,
`registry.cloudflare.com` (if the image push is refused, also `*.r2.cloudflarestorage.com`, which backs that registry),
`registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`, `dl-cdn.alpinelinux.org` and
`registry.npmjs.org`. Behind a proxy (cloud sandboxes) the script builds with the host network and proxy settings.
Permissions follow the [permissions list](https://developers.cloudflare.com/fundamentals/api/reference/permissions/) and
[Workers roles](https://developers.cloudflare.com/workers/authorization/workers/) (creating a Worker needs the account-wide
Workers Scripts edit); no deploy with such a token has been tried yet.

### If that machine cannot push the image: Workers Builds
Cloudflare then builds from GitHub, at the price of dashboard clicks: **Workers & Pages -> Create application -> GitHub** ->
`szv770/printerio`, project name `printio-backup` (exactly), branch `claude/upcoming-large-project-3d2j9p`, root directory
`tools/cloud-backup`, deploy command `npx wrangler deploy`. Then in the Worker's **Settings -> Builds**:
- **Turn off builds for non-production branches.** The repo is public: only the protected branch may ever run with this
  Worker's secrets.
- **Build watch paths:** only `tools/cloud-backup/*`.

Then run `./setup.sh --skip-deploy` (no Docker needed; the token then does not need Containers).

## Real disaster: restore into a new Supabase project
Never restore into the live project. The script refuses a database that already has tables or users, and does it all or
nothing. This needs [Docker Desktop](https://docs.docker.com/desktop/) (or ask us). Download the newest copy without
`SUSPECT` from before the damage, put it in one folder with the key file, rename it `copy.tar.age`, and build the tool
(in the `printerio` folder): `docker build -t printio-restore tools/cloud-backup/container`. To try it first with no new
project: `docker run --rm -v "${PWD}:/b" printio-restore restore verify /b/copy.tar.age /b/printio-backup-key.txt`
(run in the copy's folder; good ends `RESULT: PASS`).

1. Supabase -> **New project** (the free plan allows 2 active: pause one if needed). Copy its **Session pooler** address
   (user `postgres.<new ref>`, with the new project's password).
2. In the folder with the copy and the key:
```powershell
docker run --rm -v "${PWD}:/b" printio-restore restore supabase /b/copy.tar.age /b/printio-backup-key.txt "postgresql://postgres.NEWREF:PASSWORD@HOST:5432/postgres?sslmode=require"
```
3. By hand: Auth URL configuration and Google provider; SMTP (`deployment.md` 2.5) and `docs/email-templates`; Realtime ->
   Settings -> turn "Allow public access" off; put the new project's address and keys into the website and print server
   (`tools/self-host/setup-web.ps1` hard-codes the publishable key and project ref); re-upload the org fonts; run
   `setup.sh --rotate-db-password` with the new pooler address and run its SQL. Everyone signs in again.

## When an email says something is wrong
- **FAILED / MISSED:** the email or the Worker's **Observability** logs name the cause. `password authentication failed`:
  `./setup.sh --rotate-db-password` and run the new SQL. `server version mismatch`: Supabase moved past Postgres 17; change
  `FROM postgres:17-alpine` in `tools/cloud-backup/container/Dockerfile`. Project paused: resume it in Supabase.
- **CHECK NEEDED, restore test failed:** the file is kept, but do not count on it. Names are blanked in the email; run
  `restore verify` (below) on that file to see the full error.
- **CHECK NEEDED, shrunk or missing:** compare the newest `.counts.json` with an older one. Real data loss: restore from an
  older copy. A deliberate clean-up: delete `status/last-good.json` in the bucket and the next night becomes the new normal.

## Cost
Nothing beyond the Workers Paid $5. Measured locally at the `basic` limits (1 GiB, 1/4 vCPU) on a 25 MB database: dump,
restore test and encryption took **11 seconds**, at most **116 MiB** of memory, 2.7 CPU-seconds, for a 4.4 MB file. The table
allows **2 minutes** a night, to cover container start and slower hardware:

| Item | Used per month | Included |
|---|---|---|
| [Container](https://developers.cloudflare.com/containers/platform/pricing/) memory | 1 GiB x 1 h = 1 GiB-hour | 25 |
| Container CPU | about 2 vCPU-minutes (15 if flat out) | 375 |
| Container disk | 4 GB x 1 h = 4 GB-hours | 200 |
| Container network out | well under 1 GB | 1 TB (North America) |
| [R2](https://developers.cloudflare.com/r2/pricing/) storage | about 42 copies x 5 MB = about 0.2 GB | 10 GB free |
| R2 writes / reads | a few hundred | 1 million / 10 million |
| [Worker, Durable Object](https://developers.cloudflare.com/workers/platform/pricing/) | about 60 runs | 10 million requests |
| [Email](https://developers.cloudflare.com/email-service/platform/pricing/) | about 5 | 3,000 |

Even if every night hit the container's 15-minute limit it would stay inside the included amounts. These allowances are
shared with anything else on the account. On the Supabase side the nightly read counts toward the free plan's egress:
roughly the database size (22 MB) x 30, under 1 GB of 5 GB.

## For whoever changes the code
`cd tools/cloud-backup; npm install; npm run typecheck; npm test; npm run e2e`. `npm test` covers the checks and `setup.sh`
(against a fake wrangler). `e2e` (Docker needed) builds a local database with Supabase's own images and every repo
migration, runs `setup.sh` and its SQL, runs the Worker and container under `wrangler dev`, restores both ways and compares.
The folder has its own `package-lock.json` and is outside the pnpm workspace. After a change, run `setup.sh` again (or let
Workers Builds do it). Limits: the whole copy passes through the Worker's memory (128 MB), so revisit if a copy approaches
30 MB. The container uses the `durable_object` scheduling policy, which Cloudflare still labels beta (the other one is
deprecated).
