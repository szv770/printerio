# Weekly copy of the Supabase database (phase A in docs/TARGET-ARCHITECTURE.md; how-to and restore: docs/backup-restore.md).
# Run by the scheduled task "Printio weekly backup" (registered by setup-backup.ps1, runs as SYSTEM). Writes
# C:\ProgramData\Printio-Backups\printio-<date>_<time>.dump (pg_dump custom format) plus a .counts.txt of every table's rows,
# keeps the newest $Keep dumps and deletes older ones. The connection comes from db.env in that folder (SYSTEM/Administrators
# only) and reaches pg_dump through environment variables, never the command line. Prints/stores no secrets: the log gets
# only file names, sizes, counts and pg_dump's own error text (which never contains the password).
param([int]$Keep = 8)
$ErrorActionPreference = "Continue"   # native commands write to stderr; failures are checked by exit code
. (Join-Path $PSScriptRoot "backup-common.ps1")
Lock-BackupDir
if ((Test-Path $BackupLog) -and (Get-Item $BackupLog).Length -gt 5MB) { Move-Item $BackupLog "$BackupLog.old" -Force }
function Log($m) { "$(Get-Date -Format s) $m" | Add-Content $BackupLog }

$pgDump = Find-PgTool "pg_dump"
$pgRestore = Find-PgTool "pg_restore"
$psql = Find-PgTool "psql"
if (-not ($pgDump -and $pgRestore -and $psql)) { Log "FAILED: pg_dump/pg_restore/psql not found (docs/backup-restore.md, step 1)"; exit 1 }
try { Import-DbEnv } catch { Log "FAILED: $($_.Exception.Message)"; exit 1 }

$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$final = Join-Path $BackupDir "printio-$stamp.dump"
$tmp = "$final.partial"
Remove-Item (Join-Path $BackupDir "*.partial") -Force -ErrorAction SilentlyContinue

# Only the schemas that hold Printio's data and what it depends on. The rest (realtime, vault, graphql, ...) belongs to
# Supabase and would not restore outside it. Files in Storage buckets are NOT in the database and are not copied.
& $pgDump --format=custom --file=$tmp --schema=public --schema=private --schema=auth --schema=storage --schema=supabase_migrations --schema=extensions 2>&1 |
  ForEach-Object { Log "pg_dump: $_" }
$dumpExit = $LASTEXITCODE
if ($dumpExit -or -not (Test-Path $tmp)) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue; Log "FAILED: pg_dump exit $dumpExit"; exit 1 }

# A cheap integrity check: pg_restore must be able to read the whole table of contents.
$toc = & $pgRestore --list $tmp 2>&1
if ($LASTEXITCODE) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue; Log "FAILED: pg_restore could not read the new dump"; exit 1 }
$dataEntries = @($toc | Where-Object { "$_" -match ' TABLE DATA ' }).Count
Move-Item $tmp $final -Force

$countsFile = Join-Path $BackupDir "printio-$stamp.counts.txt"
$counts = & $psql -X -At -F "," -v ON_ERROR_STOP=1 -f (Join-Path $PSScriptRoot "backup-counts.sql") 2>&1
if ($LASTEXITCODE) { Log "WARNING: row counts failed (the dump itself is fine): $($counts -join ' ')" }
else { $counts | ForEach-Object { "$_" } | Set-Content -Path $countsFile -Encoding ASCII }

$kb = [math]::Round((Get-Item $final).Length / 1KB)
Log "OK printio-$stamp.dump $kb KB, $dataEntries tables with data"

Get-ChildItem $BackupDir -Filter "printio-*.dump" | Sort-Object Name -Descending | Select-Object -Skip $Keep |
  ForEach-Object { Remove-Item $_.FullName -Force; Log "deleted old $($_.Name)" }
Get-ChildItem $BackupDir -Filter "printio-*.counts.txt" | Where-Object { -not (Test-Path (Join-Path $BackupDir ($_.Name -replace '\.counts\.txt$', '.dump'))) } |
  ForEach-Object { Remove-Item $_.FullName -Force }
exit 0
