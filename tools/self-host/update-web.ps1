# INTERIM: delete this file when the website moves to Cloudflare (phase H/J in docs/TARGET-ARCHITECTURE.md).
# Rebuilds the website on this PC after the Agent's "Update this server" pulled new code. Run on demand by the scheduled
# task "Printio Web Update" (registered by setup-web.ps1, runs as SYSTEM, started by the Agent with `schtasks /Run`).
# It takes NO input from anywhere (only the port, fixed at registration), never pulls or installs (the Agent already did),
# moves this PC from Supabase's old public key to the new one (put back if the update fails),
# and prints/stores no secrets (the build reads apps\web\.env.production.local itself; only its output goes to the log).
#
# How the swap works: the live site keeps serving its current build folder the whole time. The new build goes into the OTHER
# of two folders (apps\web\.next-blue / .next-green; the very first live folder is plain .next). Only when the build
# succeeded does it stop the site, record the new folder in active-dist.txt (run-web.ps1 reads that), start the site and
# wait for it to answer. If it does not answer, it records the old folder again and starts the old build. The old build
# is never deleted before the new one is healthy; it stays until the next update needs its folder.
# Status: C:\ProgramData\Printio\WebUpdate\status.json (state building/done/failed + message + time), log: update.log.
param([int]$Port = 3010)
$ErrorActionPreference = "Continue"   # native commands write progress to stderr; failures are checked explicitly below
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$web = Join-Path $repo "apps\web"
$dataRoot = if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }
$dir = Join-Path $dataRoot "Printio\WebUpdate"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$log = Join-Path $dir "update.log"
$statusFile = Join-Path $dir "status.json"
$pointer = Join-Path $dir "active-dist.txt"
if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item $log "$log.old" -Force }

function Log($m) { "$(Get-Date -Format s) $m" | Add-Content $log }
function Set-Status($state, $message) {
  Log "$state : $message"
  (@{ state = $state; message = $message; at = (Get-Date -Format s) } | ConvertTo-Json) | Set-Content -Path $statusFile -Encoding UTF8
}
# The build prints pages of harmless warnings AFTER its error: repeat the error lines last, where they are looked for.
function Log-BuildErrors([long]$from) {
  try {
    $bytes = [IO.File]::ReadAllBytes($log)
    if ($from -ge $bytes.Length) { return }
    $text = [Text.Encoding]::UTF8.GetString($bytes, $from, $bytes.Length - $from).Replace("$([char]0)", "")
    $found = @($text -split "\r?\n" | Where-Object { $_ -cmatch 'error TS\d|^\W*Error:|^\W*[A-Z]\w*Error:|Failed to |Module not found|Build error|out of memory|ENOSPC|EPERM|EBUSY' } | Select-Object -First 8)
    if ($found.Count -eq 0) { $found = @("no error line found; exit code $buildExit") }
    foreach ($l in $found) { Log ("why: " + $l.Trim()) }
  } catch { Log "Could not read the build errors: $($_.Exception.Message)" }
}
function Stop-Site {
  Stop-ScheduledTask "Printio Web" -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*next*start*$Port*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
}
# Up = the site answers with 200-399 (the home page may redirect). A 5xx or no answer = not healthy.
function Test-Site {
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep 3
    try { $r = Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 "http://127.0.0.1:$Port/" -TimeoutSec 15 -ErrorAction Stop; if ([int]$r.StatusCode -lt 400) { return $true } }
    catch { if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -ge 200 -and [int]$_.Exception.Response.StatusCode -lt 400) { return $true } }
  }
  return $false
}
function Use-Build($name) {   # point run-web.ps1 at a build folder (plain .next = no pointer)
  if ($name -eq ".next") { Remove-Item $pointer -ErrorAction SilentlyContinue } else { Set-Content -Path $pointer -Value $name -Encoding ASCII }
}

# ONE-TIME MOVE to Supabase's publishable key (the legacy "anon" key is deprecated early 2027). Only a line holding exactly
# this project's old public key is changed, before the build that bakes it into the site. Both keys are public, and both
# work until the legacy ones are disabled. Any failure below puts the file back. The Update button runs the freshly pulled
# copy of this script, so this needs no extra step.
$envFile = Join-Path $web ".env.production.local"
$legacyAnon = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFrYWhhcmZ2anNyeGR1bWF6dWZlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI0NTYwMDMsImV4cCI6MjEwODAzMjAwM30.AvEEdbnbUZaGRcoXyOezP4_FBsGg0P6XTyzJ54kDBlw"
$publishable = "sb_publishable_wMKpED8q-Ejk_BxVqVw6jA_gOxhNnAC"
$script:envBefore = $null
function Use-PublishableKey {
  if (-not (Test-Path $envFile)) { return }
  $bytes = [IO.File]::ReadAllBytes($envFile)
  $latin1 = [Text.Encoding]::GetEncoding(28591)   # byte for byte: every other line stays as it was
  $text = $latin1.GetString($bytes)
  $line = "(?m)^((?:\xEF\xBB\xBF)?NEXT_PUBLIC_SUPABASE_ANON_KEY=)" + [regex]::Escape($legacyAnon) + "(?=\r?$)"
  if (-not [regex]::IsMatch($text, $line)) { return }
  if ($text -notmatch '(?m)^NEXT_PUBLIC_SUPABASE_URL=([^\r\n]+)') { Log "Public key not changed: no Supabase address in the settings file."; return }
  $url = $Matches[1].Trim().TrimEnd('/')
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -Headers @{ apikey = $publishable } "$url/auth/v1/settings" -ErrorAction Stop | Out-Null
  } catch { Log "Public key not changed: Supabase did not accept the new one ($($_.Exception.Message)). The next update tries again."; return }
  $script:envBefore = $bytes
  [IO.File]::WriteAllBytes($envFile, $latin1.GetBytes([regex]::Replace($text, $line, ('${1}' + $publishable))))
  Log "Changed the public Supabase key to the publishable one."
}
function Restore-Key {
  if ($null -eq $script:envBefore) { return }
  try { [IO.File]::WriteAllBytes($envFile, $script:envBefore); $script:envBefore = $null; Log "Put the old public key back." }
  catch { Log "Could not put the old public key back: $($_.Exception.Message)" }
}

$live = ".next"; $switching = $false
try {
  $live = if (Test-Path $pointer) { (Get-Content $pointer -Raw).Trim() } else { ".next" }
  if ($live -notmatch '^\.next(-blue|-green)?$') { $live = ".next" }
  $target = if ($live -eq ".next-blue") { ".next-green" } else { ".next-blue" }
  Set-Status "building" "Building the new website into $target while the current one ($live) keeps serving."

  $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
  if (-not $node) { $node = "C:\Program Files\nodejs\node.exe" }
  $next = Join-Path $web "node_modules\next\dist\bin\next"
  Set-Location $web
  Remove-Item (Join-Path $web $target) -Recurse -Force -ErrorAction SilentlyContinue   # the build before the live one; never the live one
  # tsconfig.json also checks .next\types. After the first swap that folder is a leftover listing pages of an old version, so
  # one moved page fails every later build. Only type notes for the build: a running site never reads them.
  Remove-Item (Join-Path $web ".next\types") -Recurse -Force -ErrorAction SilentlyContinue
  & $node "scripts\copy-pdfjs-assets.mjs" *>> $log
  Use-PublishableKey
  $logStart = if (Test-Path $log) { (Get-Item $log).Length } else { 0 }
  $env:NEXT_DIST_DIR = $target
  & $node $next build *>> $log
  $buildExit = $LASTEXITCODE
  Remove-Item Env:NEXT_DIST_DIR -ErrorAction SilentlyContinue
  if ($buildExit -ne 0 -or -not (Test-Path (Join-Path $web "$target\BUILD_ID"))) {
    Remove-Item (Join-Path $web $target) -Recurse -Force -ErrorAction SilentlyContinue
    Restore-Key
    Log-BuildErrors $logStart
    Set-Status "failed" "The new website did not build (see update.log). Nothing was changed: the site is still running $live."
    exit 1
  }

  # Files live on this PC's disk now (apps/web/lib/files): make sure the folders exist and only SYSTEM/admins can read them.
  try { & (Join-Path $PSScriptRoot "files-folder.ps1") -Repo $repo *>> $log } catch { Log "Files folder check failed: $_" }
  Log "Build ok. Switching: stopping the site, then starting it on $target."
  $switching = $true
  Stop-Site
  Use-Build $target
  Start-ScheduledTask "Printio Web"
  if (Test-Site) {
    Set-Status "done" "The website was updated (now running $target). The previous build ($live) is kept in case it is needed."
    exit 0
  }

  Log "The new build did not answer. Rolling back to $live."
  Stop-Site
  Restore-Key
  Use-Build $live
  Start-ScheduledTask "Printio Web"
  if (Test-Site) {
    Set-Status "failed" "The new website built but did not start, so the previous one ($live) was put back and is running. See update.log and web.log."
  } else {
    Set-Status "failed" "The new website did not start AND the previous one did not answer after the rollback. Run tools\self-host\setup-web.ps1 on this PC. See update.log and web.log."
  }
  exit 1
} catch {
  Remove-Item Env:NEXT_DIST_DIR -ErrorAction SilentlyContinue
  Restore-Key
  if ($switching) { Use-Build $live; Start-ScheduledTask "Printio Web" -ErrorAction SilentlyContinue }   # never leave the site stopped
  Set-Status "failed" "The website update stopped with an error: $($_.Exception.Message)"
  exit 1
}
