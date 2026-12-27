# Early warnings (`tools/health-watch`, Cloudflare Worker `printio-watch`)

Every five minutes it looks for trouble at each school, also when the school's own computer is off, and emails the owner.
Only schools that are not paused and have **Look only** on. No web address. Database side: migration 0069.

> **Status: built and tried on a local database only. Not deployed.** Migration 0069 is not on the live database.

## Rules (`src/rules.ts`)
| Problem | When | Who | Decided by |
|---|---|---|---|
| Print server offline | every server that ever connected is unseen for 30+ minutes (nothing else is judged meanwhile) | team | rule |
| Website update failed | `failed`, or `building` for over 30 minutes | team | rule |
| Print server keeps restarting | 3+ restart or silent-computer failures in 3 hours | team | rule |
| Printer | code 41xxx/42xxx or offline/error on a fresh report, or 5+ failures mostly from the printer | school (no email) | rule |
| Jobs keep failing | 5+ failures in 3 hours not explained above | team if 3+ different kinds of our own failures, else ask | rule or Jev |
| Jobs stuck | 3+ stuck, server on, no printer trouble | ask | Jev |

- **Jev** (TypeSafe) gets numbers, yes/no and our fixed failure kinds only: no school, person, file, printer or server
  name, no recorded text. 0.6 or more: team. 0.3 or less: school. In between, no answer in 8 seconds, no key, or over 100
  calls a day: **team** ("Not clear, so you are told to be safe"). An open school problem is asked again only after an
  hour or when its count doubles.
- **Solved:** offline when a server is seen again; the others after 15 minutes without the trouble. A server that keeps
  going away for over 30 minutes each time gives a new pair of emails each time.
- **When email goes out:** Sunday to Friday 07:00-22:00 in the school's time. Never on Shabbos or Yom Tov (outside
  Israel), and only until 15:00 the day before. The problem is recorded at any hour; the email waits. One that is solved
  before its email could go is never emailed, on purpose: there is nothing left to do.
- A school that is paused or turns **Look only** off: nothing more is sent, and what was open is closed without a "Solved".
- Each email links to that school on the platform page (a combined one to the list of schools).
- One email per problem and one "Solved". More than five at once come as one. A failed send is tried again.
- If the database cannot be reached three looks in a row: one email, and one when it is back.

## Deploying
1. Run `supabase/migrations/0069_early_warnings.sql` on the database.
2. Supabase -> **Project Settings -> Database -> SSL certificate**: download it. Supabase signs with its own authority,
   which a Worker cannot check by itself, so **Hyperdrive** holds the connection and checks it (`verify-full`).
3. Cloudflare API token (this account only, expiring in a week): **Workers Scripts: Edit**, **Hyperdrive: Edit**,
   **Account SSL and Certificates: Edit**.
4. ```bash
   cd tools/health-watch
   ./setup.sh --sql-only          # then run out/watch-login.sql in Supabase's SQL editor
   export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...   # from the secret store, not typed into a chat
   SUPABASE_POOLER_URL='postgresql://postgres.<ref>@<host>:5432/postgres' DB_CA_CERT_FILE=/path/prod-ca.crt ./setup.sh
   ```
   It asks for the alert address and the TypeSafe key (or set `ALERT_EMAIL`, `TYPESAFE_API_KEY`). Safe to run again; it
   prints no secret. New database password: `--sql-only`, run the SQL, run `setup.sh` again.
5. Delete the API token. `alerts@printio.app` uses the sender domain already set up (`deployment.md` 2.5).

**Not tried against the real services:** `setup.sh`'s Cloudflare calls, Hyperdrive and its certificate check, real email.
After deploying, look at the Worker's **Observability** logs: a line every five minutes with `"database":"ok"`. The login
allows 10 connections; Hyperdrive's smallest pool is 5.

## Removing it
`npx wrangler delete --name printio-watch`, then delete the Hyperdrive config `printio-watch` (dashboard) and run
`alter role printio_watch nologin;`. The website keeps working without it.

## When an email arrives
| Subject ends | Do |
|---|---|
| print server offline | Ask the school whether the computer is on and has internet. It solves itself when the server is back. |
| print server keeps restarting | Ask about power cuts or updates on that computer; read the server's log. |
| website update failed | On that computer read `update.log`, then press Update again. |
| print jobs keep failing / are stuck | Open the school on the platform page and look at the failure kinds. |
| the watcher cannot reach the database | Check Supabase: paused project, outage, or a changed password (`--sql-only`, then `setup.sh`). |

## Cost
Nothing beyond Workers Paid. A month: about 8,600 timer runs and as many Durable Object calls (10 million included);
a few database queries per look, under 2,000 a day (Hyperdrive's free allowance is 100,000 a day); a handful of emails
(3,000 included). Jev: at most 100 calls a day of about 430 input tokens, billed by TypeSafe. One of the account's cron
triggers.

## For whoever changes the code
`cd tools/health-watch; npm install; npm run typecheck; npm test; npm run e2e` (Docker; `REAL_JEV=1` also asks the real
Jev with made-up facts). Outside the pnpm workspace with its own `package-lock.json`, and like `tools/cloud-backup` not
run by CI. It imports `apps/web/lib/job-failure.ts`: a change there changes what counts as which failure here.
