<#
  Printio: the extra programs a print server needs, installed in ONE run. Safe to run on any school's print server, and safe to
  run again (every section checks first and skips what is already done).

  HOW TO RUN (on the print server, over Remote Desktop, PowerShell opened with "Run as administrator", in the repo folder):
      powershell -ExecutionPolicy Bypass -File .\tools\self-host\install-extras.ps1
  Preview what it would do, changing nothing:
      powershell -ExecutionPolicy Bypass -File .\tools\self-host\install-extras.ps1 -WhatIf

  Parameters (all optional; the defaults fit a standard Printio server):
      -AgentAccount printio-svc   the Windows account the Printio print agent runs as (it may START the convert task, nothing more)
      -ConvertAccount printio-convert   the low-rights account LibreOffice runs as (created here; its password is random and
                                  known only to Windows Task Scheduler)
      -SkipLibreOffice            leave the LibreOffice section out
      -SkipFileShareBlock         leave the file-share block out
      -WhatIf                     only say what would be done
  Later the standard setup (apps/agent/scripts/setup-agent.ps1) can call this file with the same parameters.

  SECTIONS (each feature adds its own, between "# --- section: NAME ---" and "# --- end section: NAME ---" markers):
    libreoffice  Word / Excel / PowerPoint -> PDF for the print page. Installs LibreOffice silently with winget, turns off its
                 update check, keeps .docx/.xlsx/.pptx opening in Microsoft Office (no file-type takeover), makes sure the agent
                 account can run it, and BLOCKS soffice.exe and soffice.bin in Windows Firewall (in and out, every profile),
                 so a converted document can never reach the network. LibreOffice runs as its OWN low-rights account
                 (printio-convert) through the scheduled task \Printio\Convert (tools\self-host\convert-one.ps1, copied to
                 C:\ProgramData\Printio\bin), with a memory cap, one file at a time, macros off, links never updated. The print
                 agent only drops the file in C:\ProgramData\Printio\convert and starts that task. An old LibreOffice is
                 updated, and a weekly task keeps it updated. The WebClient service is turned off (a document link to a web
                 folder would otherwise be fetched by Windows itself).
    fileshares   Blocks Windows file sharing (SMB / NetBIOS: TCP 445 and 139, UDP 137 and 138) in and out, every profile, for
                 every program. The print server needs none of it (printers are reached on port 9100, the website through
                 the Cloudflare tunnel), and a file link inside a document would otherwise make Windows itself connect out to
                 any address and send this PC's sign-in hash. Block rules win over any allow rule. Skipped on a PC joined to
                 a Windows domain (it needs SMB to the domain controller). Undo: Remove-NetFirewallRule -Group "Printio file sharing"
#>
[CmdletBinding()]
param(
  [string]$AgentAccount = "printio-svc",
  [string]$ConvertAccount = "printio-convert",
  [switch]$SkipLibreOffice,
  [switch]$SkipFileShareBlock,
  [switch]$WhatIf
)

$ErrorActionPreference = "Stop"
function Say($m) { Write-Host $m }
function Step($m) { if ($WhatIf) { Write-Host "  [preview] would: $m" -ForegroundColor Yellow } else { Write-Host "  $m" } }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { throw "Open PowerShell with 'Run as administrator' and run this again." }

$summary = New-Object System.Collections.Generic.List[string]

# --- section: libreoffice ---------------------------------------------------------------------------------------------------
function Find-LibreOfficeProgramDir {
  # The installer records its folder here; fall back to the standard location.
  foreach ($key in @("HKLM:\SOFTWARE\LibreOffice\UNO\InstallPath", "HKLM:\SOFTWARE\WOW6432Node\LibreOffice\UNO\InstallPath")) {
    try {
      $p = (Get-ItemProperty -Path $key -ErrorAction Stop)."(default)"
      if ($p -and (Test-Path (Join-Path $p "soffice.exe"))) { return $p }
    } catch { }
  }
  $std = Join-Path $env:ProgramFiles "LibreOffice\program"
  if (Test-Path (Join-Path $std "soffice.exe")) { return $std }
  return $null
}

# Same floor as MIN_LIBREOFFICE in apps/agent/src/soffice.ts (24.8.5 / 25.2.1 fix CVE-2025-1080; 24.8.4 fixes CVE-2024-12425/12426).
function Get-LibreOfficeVersion([string]$dir) {
  $ini = Join-Path $dir "version.ini"
  if (-not (Test-Path $ini)) { return $null }
  $m = Select-String -Path $ini -Pattern '^\s*(MsiProductVersion|ProductVersion)\s*=\s*([0-9][0-9.]*)' | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[2].Value } else { return $null }
}
function Test-LibreOfficePatched([string]$v) {
  if (-not $v) { return $false }
  $p = @($v.Split(".") | ForEach-Object { [int]$_ }) + @(0, 0, 0)
  if ($p[0] -gt 25 -or ($p[0] -eq 25 -and $p[1] -gt 2)) { return $true }
  if ($p[0] -eq 25 -and $p[1] -eq 2) { return $p[2] -ge 1 }
  if ($p[0] -eq 24 -and $p[1] -eq 8) { return $p[2] -ge 5 }
  return $false
}
# winget lives in the user's WindowsApps; a SYSTEM task needs its full path.
function Find-Winget {
  $cmd = Get-Command winget -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $hit = Get-ChildItem "$env:ProgramFiles\WindowsApps\Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe\winget.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ($hit) { return $hit.FullName } else { return $null }
}

function Set-LibreOfficePolicy([string]$path, [string]$value, [string]$type) {
  # LibreOffice reads Windows policies from HKLM\SOFTWARE\Policies\LibreOffice\<configuration path>; Final=true locks the value.
  $key = "HKLM:\SOFTWARE\Policies\LibreOffice\$path"
  if ($WhatIf) { Step "set LibreOffice policy $path = $value"; return }
  New-Item -Path $key -Force | Out-Null
  New-ItemProperty -Path $key -Name "Value" -Value $value -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $key -Name "Type" -Value $type -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $key -Name "Final" -Value 1 -PropertyType DWord -Force | Out-Null
}

function New-RandomPassword {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return ([Convert]::ToBase64String($bytes) + "aA1!")
}

# LibreOffice runs as $ConvertAccount through the task \Printio\Convert; the agent ($AgentAccount) may only drop files in the
# shared folder and start that task. Rerunning gives the account a new random password and registers the task again.
function Install-PrintioConvertTask([string]$dir) {
  $root = "C:\ProgramData\Printio\convert"
  $bin = "C:\ProgramData\Printio\bin"
  $soffice = Join-Path $dir "soffice.exe"
  if ($WhatIf) {
    Step "create or update the low-rights account '$ConvertAccount' (random password, no other groups)"
    Step "create $root (only SYSTEM, Administrators, '$AgentAccount' and '$ConvertAccount') and $bin (convert-one.ps1, read-only)"
    Step "register the task \Printio\Convert (runs convert-one.ps1 as '$ConvertAccount'); let '$AgentAccount' start it"
    return
  }
  $agent = Get-LocalUser -Name $AgentAccount -ErrorAction SilentlyContinue
  if (-not $agent) {
    $summary.Add("Conversions: the agent account '$AgentAccount' does not exist here - task NOT set up (use -AgentAccount)")
    Say "  The account '$AgentAccount' does not exist on this PC, so the convert task was not set up."
    return
  }
  $password = New-RandomPassword
  $secure = ConvertTo-SecureString $password -AsPlainText -Force
  $user = Get-LocalUser -Name $ConvertAccount -ErrorAction SilentlyContinue
  if ($user) { Set-LocalUser -Name $ConvertAccount -Password $secure -PasswordNeverExpires $true }
  else {
    New-LocalUser -Name $ConvertAccount -Password $secure -PasswordNeverExpires -UserMayNotChangePassword `
      -Description "Printio: runs LibreOffice for file conversions (no other rights)" | Out-Null
  }

  New-Item -ItemType Directory -Force -Path $root, $bin | Out-Null
  & icacls $root /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "${AgentAccount}:(OI)(CI)M" "${ConvertAccount}:(OI)(CI)M" /Q | Out-Null
  Copy-Item -Path (Join-Path $PSScriptRoot "convert-one.ps1") -Destination (Join-Path $bin "convert-one.ps1") -Force
  & icacls $bin /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "${ConvertAccount}:(OI)(CI)RX" "${AgentAccount}:(OI)(CI)RX" /T /Q | Out-Null

  $script = Join-Path $bin "convert-one.ps1"
  $action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -Soffice `"$soffice`" -Root `"$root`""
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances Queue -ExecutionTimeLimit (New-TimeSpan -Minutes 10) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
  Register-ScheduledTask -TaskPath "\Printio\" -TaskName "Convert" -Action $action -Settings $settings `
    -User "$env:COMPUTERNAME\$ConvertAccount" -Password $password -RunLevel Limited -Force | Out-Null
  $password = $null

  # Let the agent account start (only) this task: read + execute on the task's security descriptor.
  $sid = $agent.SID.Value
  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $task = $svc.GetFolder("\Printio").GetTask("Convert")
  $sd = $task.GetSecurityDescriptor(4)
  if ($sd -notmatch [regex]::Escape($sid)) { $task.SetSecurityDescriptor($sd + "(A;;GRGX;;;$sid)", 0) }
  Say "  Conversions run as '$ConvertAccount' through the task \Printio\Convert (memory cap, 60 s limit)."
  $summary.Add("Conversions: LibreOffice runs as '$ConvertAccount' (task \Printio\Convert); '$AgentAccount' may only start it")
}

# Keeps LibreOffice patched: every Sunday 03:17 winget upgrades it (as SYSTEM). The agent refuses an unpatched one anyway.
function Install-PrintioLibreOfficeUpdateTask {
  $wg = Find-Winget
  if (-not $wg) { $summary.Add("LibreOffice weekly update: NOT set up (no winget) - update it by hand now and then"); return }
  Step "register the weekly task \Printio\LibreOffice update (Sunday 03:17, winget upgrade, as SYSTEM)"
  if ($WhatIf) { return }
  $action = New-ScheduledTaskAction -Execute $wg -Argument ("upgrade --id TheDocumentFoundation.LibreOffice --exact --silent " +
    "--accept-package-agreements --accept-source-agreements --custom `"ISCHECKFORPRODUCTUPDATES=0 REGISTER_NO_MSO_TYPES=1 QUICKSTART=0`"")
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At "03:17"
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
  Register-ScheduledTask -TaskPath "\Printio\" -TaskName "LibreOffice update" -Action $action -Trigger $trigger -Settings $settings `
    -User "SYSTEM" -RunLevel Highest -Force | Out-Null
  $summary.Add("LibreOffice: updated weekly (task \Printio\LibreOffice update)")
}

function Install-PrintioLibreOffice {
  Say ""
  Say "== LibreOffice (Word, Excel and PowerPoint files -> PDF) =="
  $dir = Find-LibreOfficeProgramDir
  if ($dir) {
    $ver = Get-LibreOfficeVersion $dir
    if (Test-LibreOfficePatched $ver) {
      Step "LibreOffice $ver is already installed in $dir (patched) - not installing again."
    } else {
      $wg = Find-Winget
      Step "LibreOffice $ver in $dir is older than 24.8.5 (security fixes): update it with winget"
      if (-not $WhatIf) {
        if (-not $wg) { Say "  winget is not on this PC: update LibreOffice by hand from https://www.libreoffice.org/download/ then run this again." }
        else {
          & $wg upgrade --id TheDocumentFoundation.LibreOffice --exact --silent --accept-package-agreements --accept-source-agreements `
            --custom "ISCHECKFORPRODUCTUPDATES=0 REGISTER_NO_MSO_TYPES=1 QUICKSTART=0"
        }
        $dir = Find-LibreOfficeProgramDir
        $ver = Get-LibreOfficeVersion $dir
        if (-not (Test-LibreOfficePatched $ver)) {
          $summary.Add("LibreOffice: $ver is still too old - conversions stay OFF until it is 24.8.5 or newer")
          Say "  LibreOffice is still $ver. The print agent refuses to convert with it. Update it, then run this again."
        }
      }
    }
  } else {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) {
      Say "  winget is not on this PC, so LibreOffice cannot be installed automatically."
      Say "  Install it by hand from https://www.libreoffice.org/download/ (the Windows x86-64 installer), then run this script again"
      Say "  for the firewall and settings steps."
      $summary.Add("LibreOffice: NOT installed (no winget) - install by hand, then run this again")
      return
    }
    # ISCHECKFORPRODUCTUPDATES=0: no update check. REGISTER_NO_MSO_TYPES=1: Word/Excel/PowerPoint files keep opening in
    # Microsoft Office. QUICKSTART=0: no tray starter.
    Step "install LibreOffice with winget (silent; takes a few minutes)"
    if (-not $WhatIf) {
      & winget install --id TheDocumentFoundation.LibreOffice --exact --silent --accept-package-agreements --accept-source-agreements `
        --custom "ISCHECKFORPRODUCTUPDATES=0 REGISTER_NO_MSO_TYPES=1 QUICKSTART=0"
      $dir = Find-LibreOfficeProgramDir
      if (-not $dir) {
        $summary.Add("LibreOffice: winget did not finish the install (exit $LASTEXITCODE) - see above, then run this again")
        Say "  LibreOffice did not install (winget exit code $LASTEXITCODE). Nothing else in this section was changed."
        return
      }
      Say "  Installed in $dir"
    }
  }

  # No update check, no start center, macros never run (the agent's own fresh profile sets this too; this is the backstop).
  Set-LibreOfficePolicy "org.openoffice.Office.Jobs\Jobs\org.openoffice.Office.Jobs:Job['UpdateCheck']\Arguments\AutoCheckEnabled" "false" "xs:boolean"
  Set-LibreOfficePolicy "org.openoffice.Office.Common\Misc\ShowTipOfTheDay" "false" "xs:boolean"
  Set-LibreOfficePolicy "org.openoffice.Office.Common\Security\Scripting\MacroSecurityLevel" "3" "xs:int"
  Set-LibreOfficePolicy "org.openoffice.Office.Common\Security\Scripting\DisableMacrosExecution" "true" "xs:boolean"
  Set-LibreOfficePolicy "org.openoffice.Office.Common\Security\Scripting\BlockUntrustedRefererLinks" "true" "xs:boolean"
  # Links to other files are never updated and spreadsheets are never recalculated on load (Writer 2 = never, Calc 1 = never).
  Set-LibreOfficePolicy "org.openoffice.Office.Writer\Content\Update\Link" "2" "xs:int"
  Set-LibreOfficePolicy "org.openoffice.Office.Calc\Content\Update\Link" "1" "xs:int"
  Set-LibreOfficePolicy "org.openoffice.Office.Calc\Formula\Load\OOXMLRecalcMode" "1" "xs:int"
  Set-LibreOfficePolicy "org.openoffice.Office.Calc\Formula\Load\ODFRecalcMode" "1" "xs:int"

  if (-not $dir) { $dir = Join-Path $env:ProgramFiles "LibreOffice\program" } # preview only

  # Firewall: soffice may never talk to the network, in or out, on any profile. Rules are replaced, so a rerun (or a new
  # install folder) leaves exactly one current set.
  $group = "Printio LibreOffice"
  if ($WhatIf) {
    Step "replace the Windows Firewall rules in group '$group': block soffice.exe and soffice.bin, inbound and outbound, all profiles"
  } else {
    Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    foreach ($exe in @("soffice.exe", "soffice.bin")) {
      $prog = Join-Path $dir $exe
      foreach ($direction in @("Outbound", "Inbound")) {
        New-NetFirewallRule -DisplayName "Printio: block LibreOffice $exe ($direction)" -Group $group -Direction $direction `
          -Program $prog -Action Block -Profile Any -Enabled True | Out-Null
      }
    }
    Say "  Firewall: soffice.exe and soffice.bin blocked in and out."
  }

  Install-PrintioConvertTask $dir
  Install-PrintioLibreOfficeUpdateTask

  # A document can point at a web folder (WebDAV); Windows itself would fetch it, past the firewall rules above. Nothing at a
  # school print server needs WebClient.
  $wc = Get-Service -Name WebClient -ErrorAction SilentlyContinue
  if ($wc) {
    Step "turn off the WebClient service (web folders)"
    if (-not $WhatIf) { Stop-Service WebClient -Force -ErrorAction SilentlyContinue; Set-Service WebClient -StartupType Disabled }
  }

  $std = Join-Path $env:ProgramFiles "LibreOffice\program"
  if ($dir -ne $std) {
    Say "  NOTE: LibreOffice is not in the standard folder. Add this line to apps\agent\.env and restart the agent service:"
    Say "        PRINTIO_SOFFICE_PATH=$(Join-Path $dir 'soffice.exe')"
  }
  $summary.Add("LibreOffice: ready in $dir (update check off, macros off, links off, firewall blocked)")
}

if (-not $SkipLibreOffice) { Install-PrintioLibreOffice } else { $summary.Add("LibreOffice: skipped (-SkipLibreOffice)") }
# --- end section: libreoffice -----------------------------------------------------------------------------------------------

# --- section: fileshares ----------------------------------------------------------------------------------------------------
function Install-PrintioFileShareBlock {
  Say ""
  Say "== Windows file sharing (SMB) =="
  $group = "Printio file sharing"
  if ((Get-CimInstance Win32_ComputerSystem).PartOfDomain) {
    $summary.Add("File sharing: NOT blocked - this PC is in a Windows domain, which needs it (ask before blocking by hand)")
    return
  }
  $ports = @(@{ Protocol = "TCP"; Ports = @("445", "139") }, @{ Protocol = "UDP"; Ports = @("137", "138") })
  if ($WhatIf) {
    Step "replace the Windows Firewall rules in group '$group': block TCP 445/139 and UDP 137/138, in and out, all profiles"
  } else {
    Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    foreach ($p in $ports) {
      New-NetFirewallRule -DisplayName "Printio: block file sharing $($p.Protocol) out" -Group $group -Direction Outbound `
        -Protocol $p.Protocol -RemotePort $p.Ports -Action Block -Profile Any -Enabled True | Out-Null
      New-NetFirewallRule -DisplayName "Printio: block file sharing $($p.Protocol) in" -Group $group -Direction Inbound `
        -Protocol $p.Protocol -LocalPort $p.Ports -Action Block -Profile Any -Enabled True | Out-Null
    }
    Say "  Firewall: file sharing blocked in and out (TCP 445/139, UDP 137/138)."
  }
  $summary.Add("File sharing: blocked in and out (this PC cannot open or offer shared folders; undo: Remove-NetFirewallRule -Group '$group')")
}

if (-not $SkipFileShareBlock) { Install-PrintioFileShareBlock } else { $summary.Add("File sharing: block skipped (-SkipFileShareBlock)") }
# --- end section: fileshares ------------------------------------------------------------------------------------------------

Say ""
Say "== Done =="
foreach ($line in $summary) { Say "  $line" }
if ($WhatIf) { Say "  (preview only: nothing was changed)" }
Say ""
Say "Check: on the website's Print page, choose a small Word file. It should say 'Converting to PDF on the print server...' and then"
Say "show the pages. The agent's log shows 'file converted to PDF'."
