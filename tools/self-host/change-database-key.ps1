# Replaces the Supabase master ("secret") key on this PC. Admin PowerShell, from the repo folder:
#   .\tools\self-host\change-database-key.ps1
# First create the new key in Supabase; delete the old one only after this script says it worked (docs/self-host.md,
# "Changing the database key"). It asks for the new key without showing it, tries it on Supabase, keeps a locked copy of the
# files it changes, replaces only the SUPABASE_SERVICE_ROLE_KEY line, restarts the website and the gateway, and checks that
# the website reaches the database. If that check fails, the old files are put back. It never prints or logs a key.
# The website reads this key when it runs, not when it is built (apps/web/lib/env.ts), so nothing is rebuilt.
param([int]$Port = 3010)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$keyName = "SUPABASE_SERVICE_ROLE_KEY"
# Supabase refuses a secret key when the caller looks like a browser, and Windows PowerShell's default User-Agent does.
$agentName = "printio-self-host"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run this in an Administrator PowerShell." }

function Read-DotEnv($path) {
  $h = @{}
  if (Test-Path $path) {
    foreach ($line in Get-Content $path) {
      if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$' -and -not $line.TrimStart().StartsWith('#')) {
        $h[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
      }
    }
  }
  return $h
}
function Stop-Here($message) {   # only used before anything has been changed
  Write-Host "`nFAILED, nothing was changed: $message" -ForegroundColor Red
  exit 1
}
# Latin-1 maps every byte to one character and back, so all other lines stay exactly as they were (and no BOM is added).
# Writing into the existing file keeps its permissions.
$bytesAsText = [Text.Encoding]::GetEncoding(28591)
$keyLine = "(?m)^((?:\xEF\xBB\xBF)?[ \t]*$keyName[ \t]*=)[^\r\n]*"
function Test-HasKeyLine($path) { return [regex]::IsMatch($bytesAsText.GetString([IO.File]::ReadAllBytes($path)), $keyLine) }
function Set-KeyLine($path, $value) {
  $text = $bytesAsText.GetString([IO.File]::ReadAllBytes($path))
  $new = [regex]::Replace($text, $keyLine, ('${1}' + $value))
  [IO.File]::WriteAllBytes($path, $bytesAsText.GetBytes($new))
}

function Test-SiteAnswers {
  try { Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 15 "http://127.0.0.1:$Port/" | Out-Null; return $true }
  catch { return [bool]$_.Exception.Response }
}
function Restart-Site {
  Stop-ScheduledTask "Printio Web" -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*next*start*$Port*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  # The old process must be gone, or it would answer the check below while still holding the old key.
  for ($i = 0; (Test-SiteAnswers); $i++) {
    if ($i -ge 15) { throw "The old website process did not stop." }
    Start-Sleep 2
  }
  Start-ScheduledTask "Printio Web"
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep 3
    if (Test-SiteAnswers) { return }
  }
  throw "The website did not come up. See tools\self-host\web.log."
}
# A read-only website route that looks a device up with the master key: "unknown_device" means the database answered.
# HttpClient, not Invoke-WebRequest: Windows PowerShell 5.1 did not hand over the text of the website's 404 answer, so a
# working key was taken for a broken one (2026-12-24, on the real PC).
Add-Type -AssemblyName System.Net.Http
$script:siteAnswer = "no answer"
function Test-SiteReachesDatabase($secret) {
  $handler = New-Object System.Net.Http.HttpClientHandler
  $handler.UseProxy = $false
  $client = New-Object System.Net.Http.HttpClient($handler)
  try {
    $client.Timeout = [TimeSpan]::FromSeconds(30)
    $client.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", $secret)
    for ($i = 0; $i -lt 5; $i++) {
      try {
        $body = New-Object System.Net.Http.StringContent(('{"tokenHash":"' + ("0" * 64) + '"}'), [Text.Encoding]::UTF8, "application/json")
        $answer = $client.PostAsync("http://127.0.0.1:$Port/api/gateway/device/resolve", $body).GetAwaiter().GetResult()
        $text = $answer.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $code = if ($text -match '"error"\s*:\s*"([a-z_]{1,40})"') { $Matches[1] } else { "no error code" }
        $script:siteAnswer = "$([int]$answer.StatusCode) $code"
        if ([int]$answer.StatusCode -eq 404 -and $code -eq "unknown_device") { return $true }
      } catch { $script:siteAnswer = "no answer" }
      Start-Sleep 3
    }
    return $false
  } finally { $client.Dispose() }
}

# --- What is here now ---
$webEnv = Join-Path $repo "apps\web\.env.production.local"
$gwEnv = Join-Path $repo "apps\gateway\.env"
if (-not (Test-Path $webEnv) -or -not (Test-HasKeyLine $webEnv)) { Stop-Here "$webEnv has no $keyName line. Run setup-web.ps1 first." }
$web = Read-DotEnv $webEnv
$oldKey = $web[$keyName]
$supaUrl = "$($web['NEXT_PUBLIC_SUPABASE_URL'])".TrimEnd('/')
if (-not $supaUrl) { Stop-Here "$webEnv has no NEXT_PUBLIC_SUPABASE_URL." }
foreach ($scope in "Machine", "User") {
  if ([Environment]::GetEnvironmentVariable($keyName, $scope)) {
    Stop-Here "A Windows $scope environment variable $keyName exists and would override the files. Remove it first."
  }
}
if (-not (Get-ScheduledTask "Printio Web" -ErrorAction SilentlyContinue)) { Stop-Here "The 'Printio Web' task is not registered. Run setup-web.ps1 first." }
$upd = Get-ScheduledTask "Printio Web Update" -ErrorAction SilentlyContinue
if ($upd -and "$($upd.State)" -eq "Running") { Stop-Here "A website update is running. Try again when it has finished." }

# Every settings file the programs here could read the key from; only those with the line are touched.
$files = @()
foreach ($rel in "apps\gateway\.env", "apps\web\.env.production.local", "apps\web\.env.local", "apps\web\.env.production", "apps\web\.env", "apps\agent\.env") {
  $p = Join-Path $repo $rel
  if ((Test-Path $p) -and (Test-HasKeyLine $p)) { $files += $p }
}

# --- 1. Ask ---
$sec = Read-Host "Paste the NEW Supabase secret key (right-click pastes; nothing is shown)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $newKey = "$([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))".Trim() }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
if ($newKey -cnotmatch '^sb_secret_[A-Za-z0-9_\-]+$') { Stop-Here "That is not a secret key. It must start with sb_secret_ (paste all of it, nothing else)." }
if ($newKey -ceq $oldKey) { Stop-Here "That is the key already in use. Create a new one in Supabase." }

# --- 2. Try it on Supabase before changing anything ---
try {
  Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -UserAgent $agentName -Headers @{ apikey = $newKey } "$supaUrl/rest/v1/organizations?select=id&limit=1" | Out-Null
} catch {
  $status = if ($_.Exception.Response) { "Supabase answered $([int]$_.Exception.Response.StatusCode)" } else { "Supabase could not be reached" }
  Stop-Here "The new key did not work ($status). Check that you copied the whole key from this project."
}
Write-Host "The new key works on Supabase."

# --- 3. Keep the old files (SYSTEM and Administrators only) ---
# Not under ProgramData\Printio: the printio-svc account may change everything in there.
$dataRoot = if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }
$keep = Join-Path $dataRoot "Printio-KeyChange"
if (Test-Path (Join-Path $keep "*")) { Write-Host "Note: an earlier run left copies of the old files in $keep (they are kept)." }
$keep = Join-Path $keep (Get-Date -Format "yyyy-MM-dd_HHmmss")
New-Item -ItemType Directory -Force -Path $keep | Out-Null
# *S-1-5-18 = SYSTEM, *S-1-5-32-544 = Administrators (SIDs, so it works in any Windows language).
icacls.exe (Split-Path $keep -Parent) /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" /Q | Out-Null
if ($LASTEXITCODE) { Stop-Here "Could not restrict access to the folder for the copies." }
$copies = @{}
for ($i = 0; $i -lt $files.Count; $i++) {
  $copies[$files[$i]] = Join-Path $keep "$i.bak"
  [IO.File]::WriteAllBytes($copies[$files[$i]], [IO.File]::ReadAllBytes($files[$i]))
}

# The check in step 6 signs in with the gateway password. If there is none, add a random one for the check only.
$checkSecret = $web["GATEWAY_SHARED_SECRET"]
$temporary = -not $checkSecret -or $checkSecret.Length -lt 32
if ($temporary) { $checkSecret = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N") }

$done = $false
$problem = "it was interrupted"
try {
  # --- 4. Replace the one line ---
  foreach ($f in $files) { Set-KeyLine $f $newKey; Write-Host "Updated $f" }
  $final = [IO.File]::ReadAllBytes($webEnv)
  if ($temporary) { [IO.File]::AppendAllText($webEnv, "`r`nGATEWAY_SHARED_SECRET=$checkSecret`r`n") }

  # --- 5 and 6. Restart the website and prove it reaches the database ---
  Write-Host "Restarting the website (about a minute)..."
  Restart-Site
  if (-not (Test-SiteReachesDatabase $checkSecret)) { throw "The website could not read the database with the new key. It answered: $script:siteAnswer." }
  Write-Host "The website reads the database with the new key."
  # Restart once more: removes the temporary password, and the "old gateway password used" note the check leaves behind.
  if ($temporary) { [IO.File]::WriteAllBytes($webEnv, $final) }
  Restart-Site
  $done = $true
} catch {
  $problem = $_.Exception.Message
} finally {
  if (-not $done) {
    Write-Host "`nPutting the old files back ($problem)" -ForegroundColor Yellow
    $restored = $true
    foreach ($f in $files) {
      try { [IO.File]::WriteAllBytes($f, [IO.File]::ReadAllBytes($copies[$f])) }
      catch { $restored = $false; Write-Host "Could not restore $f : $($_.Exception.Message)" -ForegroundColor Red }
    }
    $siteBack = $true
    try { Restart-Site } catch { $siteBack = $false; Write-Host $_.Exception.Message -ForegroundColor Red }
    if ($restored) {
      Remove-Item $keep -Recurse -Force -ErrorAction SilentlyContinue
      $note = if ($siteBack) { "" } else { " The website is NOT answering: run setup-web.ps1 -SkipBuild." }
      Write-Host "`nFAILED, nothing was changed (the old key is back). Do NOT delete the old key in Supabase.$note" -ForegroundColor Red
    } else {
      Write-Host "`nFAILED and the old files could not all be put back. Copies are in $keep . Do NOT delete the old key in Supabase." -ForegroundColor Red
    }
  }
}
if (-not $done) { exit 1 }

# The gateway only keeps this key in its file (setup-web.ps1 reads it there) and the print agent does not use it at all.
$gw = Get-Service -DisplayName "Printio IPP Gateway" -ErrorAction SilentlyContinue
if ($gw -and ($files -contains $gwEnv)) {
  try { $gw | Restart-Service -Force; Write-Host "Restarted the gateway." }
  catch { Write-Host "Could not restart the gateway: $($_.Exception.Message). Run: Restart-Service -DisplayName 'Printio IPP Gateway'" -ForegroundColor Yellow }
}
try { Remove-Item $keep -Recurse -Force }
catch { Write-Host "Delete this folder by hand, it holds the old key: $keep" -ForegroundColor Yellow }
Write-Host "`nSUCCESS: the new key is in use. Now delete the old key in Supabase." -ForegroundColor Green
