# Creates the print server's file folders and locks them to SYSTEM and Administrators (files on the PC disk, owner
# 2026-12-17; apps/web/lib/files/store.ts). Idempotent; run by setup-web.ps1 and update-web.ps1 as SYSTEM or an admin.
# Folders: PRINTIO_FILES_DIRS from apps\web\.env.production.local (";"-separated, e.g. a second drive), else
# C:\ProgramData\Printio\files. ProgramData lets every local user read new sub-folders by default, so inheritance is cut:
# only the website (SYSTEM) and administrators can open the printed documents.
param([string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path)
$ErrorActionPreference = "Stop"
$envFile = Join-Path $Repo "apps\web\.env.production.local"
$listed = $null
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) { if ($line -match '^\s*PRINTIO_FILES_DIRS\s*=\s*(.+)$') { $listed = $Matches[1].Trim() } }
}
$dataRoot = if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }
$dirs = if ($listed) { $listed -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ } } else { @(Join-Path $dataRoot "Printio\files") }
foreach ($d in $dirs) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
  # *S-1-5-18 = SYSTEM, *S-1-5-32-544 = Administrators (SIDs, so it works in any Windows language).
  icacls $d /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" /Q | Out-Null
  if ($LASTEXITCODE) { throw "Could not lock down $d" }
  $free = (Get-PSDrive -Name ((Get-Item $d).PSDrive.Name)).Free
  Write-Host ("Files folder ready: {0} ({1:N1} GB free)" -f $d, ($free / 1GB))
}
