# One-time setup of the weekly database copy (phase A in docs/TARGET-ARCHITECTURE.md; full steps: docs/backup-restore.md).
# Admin PowerShell, from the repo folder: .\tools\self-host\setup-backup.ps1
# Needs the PostgreSQL 17+ command-line tools (pg_dump, pg_restore, psql) and the Supabase DATABASE password (not the
# service-role key). Asks for the password without showing it, finds the session-pooler address by trying both, writes
# C:\ProgramData\Printio-Backups\db.env (readable by SYSTEM and Administrators only), registers the weekly task, runs it once
# and shows the result. Rerun any time; -NewPassword asks again after a password reset. It prints no secrets.
param(
  [string]$PoolerHost,      # only if neither aws-0 nor aws-1 is right (Supabase dashboard -> Connect -> Session pooler)
  [switch]$NewPassword,
  [int]$Keep = 8
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "backup-common.ps1")
$projectRef = "qkaharfvjsrxdumazufe"

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run this in an Administrator PowerShell." }

$pgDump = Find-PgTool "pg_dump"
$psql = Find-PgTool "psql"
if (-not ($pgDump -and $psql -and (Find-PgTool "pg_restore"))) {
  throw "PostgreSQL command-line tools not found. Install them first: docs/backup-restore.md, step 1."
}
Write-Host "Using $pgDump"

Lock-BackupDir
$old = @{}
if (Test-Path $DbEnvFile) { foreach ($line in Get-Content $DbEnvFile) { if ($line -match '^(PG[A-Z]+)=(.*)$') { $old[$Matches[1]] = $Matches[2] } } }
$password = $old["PGPASSWORD"]
if ($NewPassword -or -not $password) {
  $sec = Read-Host "Supabase database password (typing is hidden)" -AsSecureString
  $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  if (-not $password) { throw "No password entered." }
}

# Each wrong try counts toward the pooler's lockout for this PC, so at most two tries, and none if db.env already works.
$candidates = if ($PoolerHost) { @($PoolerHost) } elseif ($old["PGHOST"] -and -not $NewPassword) { @($old["PGHOST"]) } else { @("aws-0-us-east-1.pooler.supabase.com", "aws-1-us-east-1.pooler.supabase.com") }
$env:PGPORT = "5432"; $env:PGUSER = "postgres.$projectRef"; $env:PGDATABASE = "postgres"; $env:PGPASSWORD = $password
$env:PGSSLMODE = "require"; $env:PGCONNECT_TIMEOUT = "30"
$found = $null; $serverMajor = 0
$ErrorActionPreference = "Continue"
foreach ($h in $candidates) {
  $env:PGHOST = $h
  $out = & $psql -X -At -c "show server_version_num" 2>&1
  if (-not $LASTEXITCODE) { $found = $h; $serverMajor = [int][math]::Floor([int]("$out".Trim()) / 10000); break }
  Write-Host "Not $h : $(("$out" -split "`n")[-1])"
}
$ErrorActionPreference = "Stop"
if (-not $found) { throw "Could not connect. Check the password (Supabase -> Project Settings -> Database), or pass -PoolerHost from Supabase -> Connect -> Session pooler." }
Write-Host "Connected through $found (Postgres $serverMajor)."
$toolMajor = Get-PgMajor $pgDump
if ($toolMajor -lt $serverMajor) { throw "pg_dump is version $toolMajor but the database is $serverMajor. Install PostgreSQL $serverMajor tools (docs/backup-restore.md, step 1)." }

$lines = @("PGHOST=$found", "PGPORT=5432", "PGUSER=postgres.$projectRef", "PGDATABASE=postgres", "PGPASSWORD=$password")
[IO.File]::WriteAllLines($DbEnvFile, $lines, (New-Object Text.UTF8Encoding $false))
Remove-Item Env:PGPASSWORD
Write-Host "Saved the connection to $DbEnvFile (SYSTEM and Administrators only)."

$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot 'run-backup.ps1')`" -Keep $Keep" -WorkingDirectory $repo
# Few retries on purpose: a wrong password retried every minute would get this PC locked out by the Supabase pooler.
$settings = New-ScheduledTaskSettingsSet -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 30) -ExecutionTimeLimit (New-TimeSpan -Hours 1) -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Printio weekly backup" -Action $action -Trigger (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At "02:30") -Settings $settings -User "SYSTEM" -RunLevel Highest -Force | Out-Null
Write-Host "Registered 'Printio weekly backup' (Sundays 02:30, keeps the newest $Keep). Running it once now..."

Start-ScheduledTask "Printio weekly backup"
Start-Sleep 3
for ($i = 0; $i -lt 100 -and (Get-ScheduledTask "Printio weekly backup").State -eq "Running"; $i++) { Start-Sleep 3 }
Get-Content $BackupLog -Tail 5
Get-ChildItem $BackupDir -Filter "printio-*.dump" | Sort-Object Name | Format-Table Name, @{ n = "KB"; e = { [math]::Round($_.Length / 1KB) } } -AutoSize
