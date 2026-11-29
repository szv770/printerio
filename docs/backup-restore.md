# Weekly database copy and restore (phase A safety net)

Supabase's free plan keeps **no backups**. This is the free replacement until Pro (`docs/TARGET-ARCHITECTURE.md`, phase A):
a weekly `pg_dump` on the owner's PC ("MLM Office"), the newest 8 kept, and a restore drill that proves a copy can be read back.

> **Status 2026-11-29: written, NOT YET RUN.** The scripts were written and reviewed by reading only: no Windows PC, no
> PowerShell and no database password were available to the session that wrote them. The phase A GO ("a restore from the copy
> has been done once") is still open. Steps 1-4 below close it; report the `RESULT:` line from step 4.

## What is copied, and what is not
| Copied (in the database) | NOT copied |
|---|---|
| Everything in `public` (29 tables), `private` (rate limits + helper functions), `auth` (users, password hashes, sign-in identities), `storage` (bucket and file *records*), `supabase_migrations` (which migrations ran), `extensions` (pgcrypto, uuid-ossp, pg_stat_statements) | **Files in Storage buckets**: `print-jobs` (162 files, 109 MB; temporary, deleted by retention anyway) and **`org-fonts`** (5 licensed font files, 498 kB: keep your own copies of the originals) |
| Tables, rows, security rules (RLS policies), functions, triggers, indexes, grants | Supabase settings outside the database: Auth URL configuration, Google sign-in provider, email templates/SMTP, API keys and JWT secret |
| | Supabase-owned schemas (realtime, vault, graphql): they hold nothing of Printio's (vault has 0 secrets) |

Measured on the live database (read-only, 2026-11-29): Postgres **17.11**, database 20 MB in total, **68 tables / 7,618 rows**
in the copied schemas, 31 users. `postgres` can read every one of those tables and sequences and bypasses row-level security,
so `pg_dump` sees all rows. Expected dump size: a few MB (estimate; the first real run will log the true size).

Where things live on the PC: `C:\ProgramData\Printio-Backups\` holds the dumps (`printio-<date>_<time>.dump` + `.counts.txt`),
`db.env` (the database connection), `backup.log` and `restore-test.log`. Only SYSTEM and Administrators can open it. It is
deliberately **not** under `C:\ProgramData\Printio`, because the hardening script gives the limited `printio-svc` account write
access to that whole tree, and a dump contains every user's email and password hash.

Scripts (`tools/self-host/`): `setup-backup.ps1` (one time), `run-backup.ps1` (the weekly task `Printio weekly backup`, Sundays
02:30, as SYSTEM, joining `Printio cron sweep` / `Printio cron cleanup`), `restore-test.ps1` (the drill), `backup-common.ps1` and
`backup-counts.sql` (shared).

## Step 1: install the PostgreSQL tools (once)
Nothing in this repo provides `pg_dump`: there is no Supabase CLI dependency, and the CLI's own `db dump` needs Docker anyway.
Use the free EDB **zip** (no installer, no service, nothing runs in the background; delete the folder to remove it):
1. On the PC, in a browser, open `https://www.enterprisedb.com/download-postgresql-binaries` and download the **Windows x86-64**
   zip of version **17** (or newer: the tools must be the same major version as Supabase's server or newer, now 17).
2. Admin PowerShell:
```powershell
Expand-Archive "$HOME\Downloads\postgresql-17*binaries.zip" "C:\Program Files\PostgreSQL"
& "C:\Program Files\PostgreSQL\pgsql\bin\pg_dump.exe" --version
```
The scripts find `C:\Program Files\PostgreSQL\pgsql\bin` by themselves (also an EDB *installer* layout `...\PostgreSQL\17\bin`, or
anything on PATH). If `--version` complains about a missing `VCRUNTIME140.dll`, install Microsoft's free "Visual C++
Redistributable x64" and retry. If Supabase upgrades the server to 18 one day, the weekly log will say `server version mismatch`:
download the 18 zip the same way.

## Step 2: the database password (once)
`pg_dump` needs the **database password**, which is not the service-role key and is not stored anywhere on the PC today.
If nobody knows it, reset it: Supabase dashboard -> Project Settings -> Database -> **Reset database password**. A reset is
safe here: nothing in Printio uses it (checked 2026-11-29: no database URL in the code, CI, `apps/gateway/.env` or the website's
env file). Do the reset **in the browser on the PC itself**, so the password only has to be pasted on the same machine (copy and
paste inside the PC works; it is copy/paste across Remote Desktop that is unreliable). A reset can take a few minutes to apply.

## Step 3: set up the weekly copy (once)
Admin PowerShell:
```powershell
cd "C:\Users\MLM Office\printerio"; git pull origin claude/upcoming-large-project-3d2j9p
.\tools\self-host\setup-backup.ps1
```
It asks for the password (hidden), finds the right Supabase pooler address by itself (`aws-0` or `aws-1-us-east-1`), saves
`db.env`, registers `Printio weekly backup`, runs it once and shows the last log lines and the dump list. Good looks like
`OK printio-2026-..dump NNN KB, NN tables with data`. After a password change: `.\tools\self-host\setup-backup.ps1 -NewPassword`.
Two wrong tries in a row are harmless; many (for example a task retrying every minute) can get the PC locked out by the
pooler for a while, which is why the task retries only twice, 30 minutes apart.

## Step 4: the restore drill (once now, then after big changes)
```powershell
.\tools\self-host\restore-test.ps1
```
It restores the newest dump into a **throwaway** Postgres it starts under `%TEMP%` on `127.0.0.1:54329` (never Supabase),
compares every table's row count with the counts saved at backup time (a few rows of drift are fine: the site keeps running
while the copy is made), checks that every security rule came back and that organizations, profiles, members, print jobs and
users are not empty, then prints `RESULT: PASS` or `FAIL` with the reasons, appends one line to `restore-test.log`, stops the
throwaway Postgres and deletes it. `-KeepRunning` leaves it up to look around with `psql`; `-Dump <path>` tests an older copy.

`pg_restore errors:` lists statements that did not apply outside Supabase (unknown until the first run; the full list is kept in
`restore-errors-last.txt`). They do not fail the drill on their own; the counts and rules decide. Send the `RESULT:` line and
the error lines to the next session; if they are all harmless, record that here.

**Phase A GO is met when this has printed `RESULT: PASS` once on the PC.** Then update the phase A status line in
`docs/TARGET-ARCHITECTURE.md`.

## Checking on it
```powershell
Get-Content C:\ProgramData\Printio-Backups\backup.log -Tail 5
```
A line starting `FAILED` means no new copy that week (older copies are never deleted by a failed run).

## Real disaster: restoring into a NEW Supabase project (UNTESTED, rehearse first)
Never restore into the live project. This path has **not been tried**: rehearse it on a throwaway free project before relying
on it. The free plan allows 2 active projects and this account already has 2 active (`printio`, `mlmi mivtza`; `canteen-pos` is
paused), so a throwaway project means pausing one first: the owner's call. Outline (admin PowerShell, `$pg` = the tools folder):
```powershell
$pg = "C:\Program Files\PostgreSQL\pgsql\bin"; $dump = (Get-ChildItem C:\ProgramData\Printio-Backups\printio-*.dump | Sort-Object Name)[-1].FullName
& "$pg\pg_restore.exe" --no-owner --schema=public --schema=private --schema=supabase_migrations -f "$env:TEMP\app.sql" $dump
& "$pg\pg_restore.exe" -l $dump | Where-Object { $_ -match 'TABLE DATA (auth|storage) ' -and $_ -notmatch 'schema_migrations|storage migrations' } | Set-Content "$env:TEMP\auth.list"
& "$pg\pg_restore.exe" --data-only -L "$env:TEMP\auth.list" -f "$env:TEMP\auth-data.sql" $dump
$env:PGHOST = "aws-0-us-east-1.pooler.supabase.com"; $env:PGUSER = "postgres.<NEW-PROJECT-REF>"; $env:PGDATABASE = "postgres"; $env:PGSSLMODE = "require"
& "$pg\psql.exe" -c "SET session_replication_role = replica" -f "$env:TEMP\auth-data.sql" -f "$env:TEMP\app.sql"
```
(`psql` asks for the new project's password; the auth users go in first, with triggers off, so the app tables' rows and rules
follow; run without `--single-transaction` first to see every failure, as Supabase's own guide advises, and fix those.)
Afterwards, by hand: Auth URL configuration and Google provider, email templates (`docs/email-templates`), new API keys into
`apps/gateway/.env` **and** the anon key and project ref hard-coded in `tools/self-host/setup-web.ps1`, re-upload the org fonts,
then rerun `setup-web.ps1`. Everyone signs in again (new JWT secret). Delete the `%TEMP%` SQL files after: they hold all data.

## Optional, not built: a copy off the PC
Today every copy sits on the same PC as everything else: a dead disk or a stolen PC loses both. Free options, each needing the
owner's yes because a dump holds every user's email and password hash: (a) a USB drive swapped in now and then
(`Copy-Item C:\ProgramData\Printio-Backups\printio-*.dump E:\`), or (b) a folder synced by Google Drive for desktop if it is
already on the PC. For (b) the weekly task cannot simply write there: it runs as SYSTEM, and a Drive folder belongs to one
signed-in user, so it would need a second, user-level task. Supabase Pro (daily backups off-site) remains the plan before the
second school.
