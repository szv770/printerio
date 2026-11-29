# Shared by setup-backup.ps1, run-backup.ps1 and restore-test.ps1 (dot-sourced). How-to: docs/backup-restore.md.
# NOT under C:\ProgramData\Printio: docs/hardening/limit-printio-services.ps1 gives printio-svc Modify on that whole tree
# (recursively, /T), and a dump holds every user's email and password hash. Only SYSTEM and Administrators may read this folder.
$BackupDir = Join-Path $(if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }) "Printio-Backups"
$DbEnvFile = Join-Path $BackupDir "db.env"
$BackupLog = Join-Path $BackupDir "backup.log"

function Lock-BackupDir {
  New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
  # SIDs, not names, so it works on a non-English Windows: S-1-5-18 = SYSTEM, S-1-5-32-544 = Administrators.
  & icacls.exe $BackupDir /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" /Q | Out-Null
  if ($LASTEXITCODE) { throw "Could not restrict access to $BackupDir (icacls exit $LASTEXITCODE)" }
}

# The EDB zip extracted into C:\Program Files\PostgreSQL gives ...\pgsql\bin; the EDB installer gives ...\<major>\bin.
function Find-PgTool($name) {
  $c = Get-Command "$name.exe" -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $zip = "C:\Program Files\PostgreSQL\pgsql\bin\$name.exe"
  if (Test-Path $zip) { return $zip }
  $hit = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\$name.exe" -ErrorAction SilentlyContinue |
    Sort-Object { [int]("0" + ($_.Directory.Parent.Name -replace '\D', '')) } -Descending | Select-Object -First 1
  if ($hit) { return $hit.FullName }
  return $null
}

function Get-PgMajor($exe) {
  $v = (& $exe --version) -join " "
  if ($v -match '(\d+)\.\d+') { return [int]$Matches[1] }
  return 0
}

# Same line format as setup-web.ps1's Read-DotEnv, but only the libpq PG* names are loaded, and quotes are kept (a password may contain them).
function Import-DbEnv {
  if (-not (Test-Path $DbEnvFile)) { throw "No $DbEnvFile. Run setup-backup.ps1 first (docs/backup-restore.md)." }
  foreach ($line in Get-Content $DbEnvFile) {
    if ($line -match '^(PGHOST|PGPORT|PGUSER|PGDATABASE|PGPASSWORD)=(.*)$') { Set-Item "Env:$($Matches[1])" $Matches[2] }
  }
  $env:PGSSLMODE = "require"
  $env:PGCONNECT_TIMEOUT = "30"
}
