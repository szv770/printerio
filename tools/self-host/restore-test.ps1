# Restore drill: the phase A GO check in docs/TARGET-ARCHITECTURE.md (steps: docs/backup-restore.md).
# Admin PowerShell, from the repo folder: .\tools\self-host\restore-test.ps1   (or -Dump <path> for an older copy)
# Restores a dump (default: the newest) into a THROWAWAY Postgres it starts under %TEMP% on 127.0.0.1:54329, compares every
# table's rows with the counts saved at backup time and the security rules (policies) with the dump's list, prints PASS or
# FAIL, then stops that Postgres and deletes it (-KeepRunning leaves it up to look around). It never connects to Supabase.
param([string]$Dump, [switch]$KeepRunning)
$ErrorActionPreference = "Continue"   # native commands write to stderr; failures are checked by exit code
. (Join-Path $PSScriptRoot "backup-common.ps1")

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run this in an Administrator PowerShell (the backups are Administrators-only)." }
$tools = @{}
foreach ($t in "initdb", "pg_ctl", "pg_restore", "psql") {
  $tools[$t] = Find-PgTool $t
  if (-not $tools[$t]) { throw "$t not found. The restore drill needs the full PostgreSQL zip (docs/backup-restore.md, step 1)." }
}
if (-not $Dump) { $Dump = (Get-ChildItem $BackupDir -Filter "printio-*.dump" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1).FullName }
if (-not $Dump -or -not (Test-Path $Dump)) { throw "No dump found in $BackupDir. Make one: Start-ScheduledTask 'Printio weekly backup'" }
Write-Host "Restoring $Dump"

# Nothing from db.env or the user's environment may point the tools at Supabase.
foreach ($v in "PGHOST", "PGHOSTADDR", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE", "PGSERVICE", "PGPASSFILE") { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
$env:PGHOST = "127.0.0.1"; $env:PGPORT = "54329"; $env:PGUSER = "postgres"; $env:PGDATABASE = "postgres"

$scratch = Join-Path $env:TEMP "printio-restore-test"
$data = Join-Path $scratch "data"
if (Test-Path (Join-Path $data "postmaster.pid")) { & $tools["pg_ctl"] stop -D $data -m fast 2>&1 | Out-Null }
Remove-Item $scratch -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $scratch | Out-Null

& $tools["initdb"] -D $data -U postgres -A trust -E UTF8 --locale=C 2>&1 | Out-Null
if ($LASTEXITCODE) { throw "initdb failed (exit $LASTEXITCODE)" }
"port = 54329", "listen_addresses = '127.0.0.1'" | Add-Content -Path (Join-Path $data "postgresql.conf") -Encoding ASCII
# Not piped: the server it starts would inherit the pipe and PowerShell would wait on it forever.
& $tools["pg_ctl"] start -D $data -l (Join-Path $scratch "server.log") -w
if ($LASTEXITCODE) { throw "The throwaway Postgres did not start. See $scratch\server.log" }

# Supabase's API roles: the security rules name them, so they must exist before the restore.
& $tools["psql"] -X -q -v ON_ERROR_STOP=1 -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;" -c "create database printio_restore" 2>&1 | Out-Null
if ($LASTEXITCODE) { throw "Could not prepare the throwaway database." }

$errFile = Join-Path $scratch "restore-errors.txt"
& $tools["pg_restore"] --no-owner --no-privileges --dbname=printio_restore $Dump 2>&1 | ForEach-Object { "$_" } | Set-Content -Path $errFile
$errors = @(Get-Content $errFile | Where-Object { $_ -match 'error:' })

$restored = @{}
& $tools["psql"] -X -At -F "," -d printio_restore -f (Join-Path $PSScriptRoot "backup-counts.sql") 2>&1 |
  ForEach-Object { $p = "$_" -split ","; if ($p.Count -eq 2 -and $p[1] -match '^\d+$') { $restored[$p[0]] = [long]$p[1] } }
$expected = @{}
$countsFile = $Dump -replace '\.dump$', '.counts.txt'
if (Test-Path $countsFile) { foreach ($l in Get-Content $countsFile) { $p = $l -split ","; if ($p.Count -eq 2 -and $p[1] -match '^\d+$') { $expected[$p[0]] = [long]$p[1] } } }

$problems = @()
if ($expected.Count -eq 0) { $problems += "no saved counts next to the dump ($countsFile)" }
foreach ($t in ($expected.Keys | Sort-Object)) {
  if (-not $restored.ContainsKey($t)) { $problems += "missing table $t"; continue }
  # The counts are taken seconds after the dump while the site keeps running, so allow a few rows of drift.
  $d = [math]::Abs($restored[$t] - $expected[$t])
  if ($d -gt [math]::Max(5, $expected[$t] / 100)) { $problems += "$t has $($restored[$t]) rows, the backup counted $($expected[$t])" }
  elseif ($d) { Write-Host "  (small difference, fine) $t : $($restored[$t]) vs $($expected[$t])" }
}
foreach ($t in "public.organizations", "public.profiles", "public.organization_members", "public.print_jobs", "auth.users") {
  if (-not $restored[$t]) { $problems += "$t is empty or missing" }
}
$policiesInDump = @(& $tools["pg_restore"] --list $Dump | Where-Object { "$_" -match ' POLICY ' }).Count
$policiesRestored = [int]("$(& $tools['psql'] -X -At -d printio_restore -c 'select count(*) from pg_policies')".Trim())
if ($policiesRestored -ne $policiesInDump) { $problems += "security rules: $policiesRestored restored, the dump has $policiesInDump" }

$rows = ($restored.Values | Measure-Object -Sum).Sum
$verdict = if ($problems.Count -eq 0) { "PASS" } else { "FAIL" }
Write-Host ""
Write-Host "Tables restored: $($restored.Count) (backup counted $($expected.Count)), rows: $rows, security rules: $policiesRestored of $policiesInDump"
Write-Host "pg_restore errors: $($errors.Count) (full list: $errFile)"
$errors | Select-Object -First 15 | ForEach-Object { Write-Host "  $_" }
$problems | ForEach-Object { Write-Host "  PROBLEM: $_" }
Write-Host "RESULT: $verdict"
"$(Get-Date -Format s) $verdict $(Split-Path $Dump -Leaf) tables=$($restored.Count)/$($expected.Count) rows=$rows policies=$policiesRestored/$policiesInDump restore_errors=$($errors.Count) problems=$($problems.Count)" |
  Add-Content (Join-Path $BackupDir "restore-test.log")

if ($KeepRunning) {
  Write-Host "`nStill running. Look around:  & '$($tools['psql'])' -h 127.0.0.1 -p 54329 -U postgres printio_restore"
  Write-Host "Stop and delete it after:     & '$($tools['pg_ctl'])' stop -D '$data'; Remove-Item -Recurse -Force '$scratch'"
} else {
  & $tools["pg_ctl"] stop -D $data -m fast 2>&1 | Out-Null
  Start-Sleep 2
  if ($errors.Count) { Copy-Item $errFile (Join-Path $BackupDir "restore-errors-last.txt") -Force }
  Remove-Item $scratch -Recurse -Force -ErrorAction SilentlyContinue
}
