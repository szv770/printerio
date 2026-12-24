# Running the web app on the Windows PC (instead of Vercel)

Why: Vercel's free plan blocks the account when its CPU quota runs out. The same code runs with `next start`.
Going back is: move the domain and env vars back to Vercel; nothing in the code changes.

## One command (on the PC, in an admin PowerShell, in the repo folder)
```powershell
git pull origin claude/upcoming-large-project-3d2j9p
powershell -ExecutionPolicy Bypass -File .\tools\self-host\setup-web.ps1 -Domain beta.printio.app -SwitchServices
```
It reads Supabase URL, service-role key, gateway secret and base domain from `apps\gateway\.env`, writes the git-ignored
`apps\web\.env.production.local`, builds, registers the scheduled tasks (`Printio Web`, `Printio cron sweep`,
`Printio cron cleanup`), starts the site on `127.0.0.1:3010`, and (with `-SwitchServices`) points the agent and gateway
at it and restarts their services (backups: `.env.bak`). Logs: `tools\self-host\web.log`, `cron.log`.

## Two dashboard steps the script cannot do
1. Cloudflare -> Zero Trust -> Networks -> Tunnels -> the named tunnel -> Public hostnames: add `beta.printio.app` ->
   HTTP -> `localhost:3010`, above the `*.szvtech.org` rule. The `printio.app` zone must be in the same Cloudflare account.
2. Supabase -> Authentication -> URL Configuration: Site URL `https://beta.printio.app`, add `https://beta.printio.app/**`
   to the redirect URLs.

The IPP gateway stays on `szvtech.org` (devices already use it); moving it means everyone re-adds the printer.

## Extra programs (one script, run once over Remote Desktop)
Some features need a program on the PC. They all go into `tools\self-host\install-extras.ps1` (one `# --- section ---` each),
run once in an admin PowerShell in the repo folder, and safe to run again:
```powershell
powershell -ExecutionPolicy Bypass -File .\tools\self-host\install-extras.ps1 -WhatIf   # preview, changes nothing
powershell -ExecutionPolicy Bypass -File .\tools\self-host\install-extras.ps1
```
Today: LibreOffice, so the Print page takes Word, Excel and PowerPoint files. The website never opens them (`Printio Web` runs
as SYSTEM). The print agent (`printio-svc`) puts each file in `C:\ProgramData\Printio\convert\job-*` and starts the scheduled
task `\Printio\Convert`, which runs `C:\ProgramData\Printio\bin\convert-one.ps1` as a separate local account
`printio-convert` (random password, not an admin, cannot read the agent's secret or the website's `.env`). That script caps
LibreOffice's memory (Windows Job Object, 1.5 GB), stops it after 60 s and deletes its profile. The script also: upgrades an
old LibreOffice (the agent refuses anything older than 24.8.5 / 25.2.1), adds a weekly `winget upgrade` task (Sundays 03:17),
sets "never update links" and "never recalculate on load" as machine policies, blocks `soffice` in Windows Firewall and
turns off the WebClient service (no WebDAV fetches). Also needs migration `0059_file_conversions.sql` applied and the updated
agent (the "Update server" button). Before the migration or without LibreOffice the form says the converter is not installed
yet; with an old agent it says after about a minute that the print server did not pick the file up. It also blocks Windows file sharing (SMB/NetBIOS, TCP 445/139 and UDP
137/138) in and out for the whole PC (owner's OK, 2026-12-08: the PC only runs Printio), so a file link in a document cannot make
Windows connect out. Skipped on a domain-joined PC. Undo: `Remove-NetFirewallRule -Group "Printio file sharing"`.
Pictures and text files need nothing on the PC (the browser converts them).

## Changing the database key
For when the Supabase master ("secret", `sb_secret_...`) key may have been copied somewhere it should not be. Pick a quiet
moment: the website restarts twice (a minute or two). The PC needs this script first (**Update server**, or `git pull`).

1. Supabase dashboard -> the project -> **Settings -> API Keys**: create a **new secret key** and copy it. Leave the old one.
2. On the PC, in an **Administrator** PowerShell in the repo folder:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\tools\self-host\change-database-key.ps1
   ```
3. Right-click to paste the new key (nothing is shown), press Enter, and wait for the last line.
4. Only if it says `SUCCESS`: back on **Settings -> API Keys**, delete the **old secret key** (this cannot be undone).
   If it says `FAILED`, delete nothing and keep the message.
5. Open the website, print one page from it and one from a phone's print dialog.

**Do not** rotate or revoke the legacy JWT secret: everyone would be signed out. Leave the legacy `anon` / `service_role`
keys alone during these steps; see "Turning off the legacy keys" below.

What the script touches: the `SUPABASE_SERVICE_ROLE_KEY` line in `apps\web\.env.production.local` (the website, the only
program that uses it) and `apps\gateway\.env` (kept there for `setup-web.ps1`). The print agent and the weekly database copy
(database password) do not use it. Old `.env.bak` files still hold the old key, which is useless once deleted.

Side effect: unless `PRINTIO_FILES_SECRET` is set (no script sets it), file links are signed with a value made from this key,
so links made before the change stop working: an upload under way has to be started again, and preview or download links
(2 to 5 minutes long) have to be reopened. New links work at once; no stored file or job is affected.

## Turning off the legacy keys
The website uses the publishable key (`sb_publishable_...`); "Update server" moves an existing PC over by itself. Supabase
drops the legacy `anon` / `service_role` keys in early 2027. Disabling them yourself is safe once all of these are true:
- On the PC this prints `True` (in the repo folder):
  ```powershell
  Select-String -Quiet -Path .\apps\web\.env.production.local -Pattern '^NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_'
  ```
- The master key on the PC is a `sb_secret_...` key (not one starting `eyJ`).
- Nothing else of yours uses a key starting `eyJ` for this project.
- A few days have passed, so browser tabs and installed apps have loaded the new website.

Then: **Settings -> API Keys**, disable the legacy keys (it can be undone there). Sign in and print once to check.
This is not the JWT secret, which stays as it is.

## Weekly database copy
Separate one-time setup (needs the PostgreSQL tools and the Supabase database password): `docs/backup-restore.md`.
It adds the task `Printio weekly backup` (Sundays 02:30) and a restore drill. Not yet run on the PC.
