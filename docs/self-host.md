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
Today: LibreOffice, so the Print page takes Word, Excel and PowerPoint files. It is run by the print **agent** (account
`printio-svc`), never by the website (`Printio Web` runs as SYSTEM), and the script blocks `soffice.exe`/`soffice.bin` in Windows
Firewall. Also needs migration `0059_file_conversions.sql` applied and the updated agent (the "Update server" button). Before the
migration or without LibreOffice the form says the converter is not installed yet; with an old agent it says after about a
minute that the print server did not pick the file up. Pictures and text files need nothing on the PC (the browser converts them).

## Weekly database copy
Separate one-time setup (needs the PostgreSQL tools and the Supabase database password): `docs/backup-restore.md`.
It adds the task `Printio weekly backup` (Sundays 02:30) and a restore drill. Not yet run on the PC.
