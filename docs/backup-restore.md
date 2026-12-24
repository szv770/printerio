# Nightly database copy (Cloudflare) and restore

Supabase's free plan keeps **no backups**. `tools/cloud-backup` makes one every night at Cloudflare, with no PC involved.
The older PC-based scripts (`tools/self-host/*backup*.ps1`, `restore-test.ps1`; never run) remain as an alternative.

> **Status 2026-12-24: built and tested on a local copy, NOT deployed.** Phase 0(c) of `PLAN-CLOUD-MOVE.md` is met when
> "Prove it" below has printed `RESULT: PASS` on a copy made from the live database.

## How it works
At 07:17 UTC (about 3 am New York) a Worker starts a small Cloudflare Container that runs the real `pg_dump`, locks the
file with your key, and the Worker stores it in a private R2 bucket. The Worker has no web address.

- **In the copy:** `public`, `private`, `auth` (people, password hashes, sign-in identities), `supabase_migrations`, plus
  the storage bucket list and the storage/realtime security rules. **Not in it:** uploaded files (print jobs, the org
  fonts: keep the font originals) and Supabase dashboard settings (sign-in providers, addresses, email, API keys).
- **Kept:** every night for 30 days (`daily/`), and the first good one of each month for a year (`monthly/`). A bucket
  lock stops anything, including a bug in the job, from deleting or overwriting them before that.
- **Checks each night:** the expected tables are there and the main ones not empty; the file is not tiny, and neither it
  nor those tables have shrunk by half since the last good one. Row counts are stored beside each file (`.counts.json`).
- **Email** when: a night fails; a copy looks wrong (saved with `SUSPECT` in its name); six hours later there is still no
  good copy from the last day; the first copy is saved; and a short "all good" every Sunday. **If the Sunday email stops
  coming, something is wrong** (for example the Worker was deleted, which cannot email you).

## The key: read this first
The copy can only be opened with your **key file**. Cloudflare has just the public half, which locks but cannot open.

- **If the key file is lost, every existing copy is useless. Nobody can recover it.** Keep two: one in your password
  manager, one on a USB stick or printed. Never in the repo, in email or in the bucket.
- Lost but Supabase still fine: make a new key, replace `AGE_RECIPIENT`. New copies work; old ones stay unreadable.
- Someone else gets the key: they also need access to the bucket to see anything. Make a new key and replace it.

## Setup (once, about 30 minutes)
The code must be merged into the default branch first.

1. **Make the key.** Windows PowerShell: `winget install FiloSottile.age`, close and reopen PowerShell, then
   `age-keygen -o "$HOME\Documents\printio-backup-key.txt"`. Open that file in Notepad. The line `# public key: age1...`
   is the public half (it is very long; copy all of it, without `# public key: `). Store the file as described above.
2. **Make the read-only login.** Supabase dashboard -> **SQL Editor** -> New query: paste
   `tools/cloud-backup/sql/create-backup-login.sql`, put a long password of letters and digits in it, **Run**.
3. **Get the database address.** Supabase -> **Connect** (top bar) -> **Session pooler**. It looks like
   `postgresql://postgres.abcd1234:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres`.
   Change `postgres.abcd1234` to `printio_backup.abcd1234` (keep your own letters) and `[YOUR-PASSWORD]` to the password.
4. **Make the bucket.** Cloudflare dashboard -> **R2 Object Storage** (turn R2 on if asked) -> **Create bucket**, name
   `printio-backups`, Standard. Leave public access off. Then in the bucket's **Settings**:
   - **Object lifecycle rules** -> add: prefix `daily/`, delete after **31** days; add: prefix `monthly/`, delete after **366** days.
   - **Bucket lock rules** -> add: prefix `daily/`, retain **30** days; add: prefix `monthly/`, retain **365** days.
5. **Deploy from GitHub** (no tools needed). **Workers & Pages** -> **Create application** -> **GitHub** ->
   `szv770/printerio`. Project name `printio-backup` (exactly), branch `claude/upcoming-large-project-3d2j9p`, path /
   root directory `tools/cloud-backup`, build command empty, deploy command `npx wrangler deploy`. Save and deploy.
   Afterwards in the Worker's **Settings -> Builds -> Build watch paths**, include only `tools/cloud-backup/*`.
6. **Email.** `printio.app` is already set up for sending (`deployment.md` 2.5). Cloudflare -> **Compute -> Email
   Service -> Email Routing -> Destination addresses**: add the address that should get the alerts and click the link in
   the email it receives (sending to a verified address is free).
7. **Secrets.** Worker `printio-backup` -> **Settings -> Variables and Secrets** -> add, each with type **Secret**:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the address from step 3 |
   | `AGE_RECIPIENT` | the public key from step 1 (`age1...`) |
   | `ALERT_EMAIL` | the address from step 6 |

   Optional: `DB_CA_CERT` (the certificate from Supabase -> Project Settings -> Database -> SSL, pasted whole: the
   connection then also checks it is really Supabase), and `HEARTBEAT_URL` (a ping address from a free monitor such as
   healthchecks.io, so someone outside Cloudflare notices if the Worker itself dies).
8. **Run it now.** Worker -> **Settings -> Trigger events** -> add a Cron Trigger about 20 minutes from now in **UTC**
   (for 14:45 UTC: `45 14 * * *`). Expect the email "first copy saved". Then delete that extra trigger. No email: open
   the Worker's **Observability** logs.

## Prove it (after setup, then every few months)
Needs [Docker Desktop](https://docs.docker.com/desktop/) running. It touches nothing live: the database it restores into
exists only inside the container. Cloudflare cannot do this for you, because only you have the key.

1. R2 -> `printio-backups` -> `daily/` -> download the newest `.tar.age` file. Put it and the key file in one empty folder
   and rename the download to `copy.tar.age`.
2. In PowerShell (first line in the `printerio` folder, then the second in the folder from step 1):
```powershell
docker build -t printio-restore tools/cloud-backup/container
docker run --rm -v "${PWD}:/b" printio-restore restore verify /b/copy.tar.age /b/printio-backup-key.txt
```
Good ends with `RESULT: PASS (NN tables, NNNN rows match)`.

## Real disaster: restore into a new Supabase project
Never restore into the live project. The script refuses a database that already has tables or users, and does it all or
nothing. Download a copy as above (the newest one without `SUSPECT`, from before the damage).

1. Supabase -> **New project** (the free plan allows 2 active: pause one if needed). Copy its **Session pooler** address
   (user `postgres.<new ref>`, with the new project's password).
2. In the folder with the copy and the key (image built as above):
```powershell
docker run --rm -v "${PWD}:/b" printio-restore restore supabase /b/copy.tar.age /b/printio-backup-key.txt "postgresql://postgres.NEWREF:PASSWORD@HOST:5432/postgres?sslmode=require"
```
3. By hand: Auth URL configuration and Google provider; SMTP (`deployment.md` 2.5) and `docs/email-templates`; Realtime ->
   Settings -> turn "Allow public access" off; put the new project's address and keys into the website and print server
   (`tools/self-host/setup-web.ps1` hard-codes the anon key and project ref); re-upload the org fonts; run the login SQL
   again and update `DATABASE_URL`. Everyone signs in again.

## When an email says something is wrong
- **FAILED / MISSED:** the email or the Worker's logs name the cause. `password authentication failed`: redo setup steps
  2-3 (`alter role printio_backup password '...'`). `server version mismatch`: Supabase moved past Postgres 17; change
  `FROM postgres:17-alpine` in `tools/cloud-backup/container/Dockerfile`. Project paused: resume it in Supabase.
- **CHECK NEEDED:** compare the newest `.counts.json` with an older one. Real data loss: restore from an older copy. A
  deliberate clean-up: delete `status/last-good.json` in the bucket and the next night becomes the new normal.

## Cost
Nothing beyond the Workers Paid $5, on these assumptions (a generous 5 minutes of container per night, `basic` size:
1/4 vCPU, 1 GiB, 4 GB disk; a real run should take about a minute):

| Item | Used per month | Included |
|---|---|---|
| [Container](https://developers.cloudflare.com/containers/platform/pricing/) memory | 1 GiB x 2.5 h = 2.5 GiB-hours | 25 |
| Container CPU (at most) | 1/4 x 150 min = 37.5 vCPU-minutes | 375 |
| Container disk | 4 GB x 2.5 h = 10 GB-hours | 200 |
| Container network out | well under 1 GB | 1 TB (North America) |
| [R2](https://developers.cloudflare.com/r2/pricing/) storage | about 42 copies x under 5 MB = under 0.25 GB | 10 GB free |
| R2 writes / reads | a few hundred | 1 million / 10 million |
| [Worker, Durable Object](https://developers.cloudflare.com/workers/platform/pricing/) | about 60 runs | 10 million requests |
| [Email](https://developers.cloudflare.com/email-service/platform/pricing/) to a verified address | a few | free |

Even if every night hit the container's 15-minute limit it would stay inside the included amounts. These allowances are
shared with anything else on the account. On the Supabase side the nightly read counts toward the free plan's egress:
roughly the database size (22 MB) x 30, under 1 GB of 5 GB.

## For whoever changes the code
`cd tools/cloud-backup; npm install; npm run typecheck; npm test; npm run e2e`. `e2e` (Docker needed) builds a local
database with Supabase's own images and every repo migration, runs the Worker and container under `wrangler dev`,
restores both ways and compares. The folder has its own `package-lock.json` and is outside the pnpm workspace.
Limits: the whole copy passes through the Worker's memory (128 MB), so revisit if a copy approaches 30 MB. The container
uses the `durable_object` scheduling policy, which Cloudflare still labels beta (the other one is deprecated).
