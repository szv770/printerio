<#
  Printio: the extra programs a print server needs, installed in ONE run. Safe to run on any school's print server, and safe to
  run again (every section checks first and skips what is already done).

  HOW TO RUN (on the print server, over Remote Desktop, PowerShell opened with "Run as administrator", in the repo folder):
      powershell -ExecutionPolicy Bypass -File .\tools\self-host\install-extras.ps1
  Preview what it would do, changing nothing:
      powershell -ExecutionPolicy Bypass -File .\tools\self-host\install-extras.ps1 -WhatIf

  Parameters (all optional; the defaults fit a standard Printio server):
      -AgentAccount printio-svc   the Windows account the Printio print agent runs as (it runs LibreOffice)
      -SkipLibreOffice            leave the LibreOffice section out
      -WhatIf                     only say what would be done
  Later the standard setup (apps/agent/scripts/setup-agent.ps1) can call this file with the same parameters.

  SECTIONS (each feature adds its own, between "# --- section: NAME ---" and "# --- end section: NAME ---" markers):
    libreoffice  Word / Excel / PowerPoint -> PDF for the print page. Installs LibreOffice silently with winget, turns off its
                 update check, keeps .docx/.xlsx/.pptx opening in Microsoft Office (no file-type takeover), makes sure the agent
                 account can run it, and BLOCKS soffice.exe and soffice.bin in Windows Firewall (in and out, every profile),
                 so a converted document can never reach the network. The print agent (not the website, which runs as SYSTEM)
                 is what runs LibreOffice, one file at a time, with macros off.
#>
[CmdletBinding()]
param(
  [string]$AgentAccount = "printio-svc",
  [switch]$SkipLibreOffice,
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

function Set-LibreOfficePolicy([string]$path, [string]$value, [string]$type) {
  # LibreOffice reads Windows policies from HKLM\SOFTWARE\Policies\LibreOffice\<configuration path>; Final=true locks the value.
  $key = "HKLM:\SOFTWARE\Policies\LibreOffice\$path"
  if ($WhatIf) { Step "set LibreOffice policy $path = $value"; return }
  New-Item -Path $key -Force | Out-Null
  New-ItemProperty -Path $key -Name "Value" -Value $value -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $key -Name "Type" -Value $type -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $key -Name "Final" -Value 1 -PropertyType DWord -Force | Out-Null
}

function Install-PrintioLibreOffice {
  Say ""
  Say "== LibreOffice (Word, Excel and PowerPoint files -> PDF) =="
  $dir = Find-LibreOfficeProgramDir
  if ($dir) {
    Step "LibreOffice is already installed in $dir - not installing again."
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

  # The print agent's account runs LibreOffice: it needs read + run on the program folder (Program Files gives every user that by
  # default; this only checks, and adds it if a hardened PC took it away).
  $acct = Get-LocalUser -Name $AgentAccount -ErrorAction SilentlyContinue
  if (-not $acct) {
    Step "the account '$AgentAccount' does not exist on this PC - skipped the permission check (the agent runs as another account)."
  } else {
    $root = Split-Path $dir -Parent
    $acl = (Get-Acl $root).Access | Where-Object {
      ($_.IdentityReference -match "\\$AgentAccount$" -or $_.IdentityReference -match "BUILTIN\\Users$") -and
      $_.AccessControlType -eq "Allow" -and ($_.FileSystemRights.ToString() -match "ReadAndExecute|FullControl|Modify")
    }
    if ($acl) {
      Step "'$AgentAccount' can already run LibreOffice."
    } else {
      Step "grant '$AgentAccount' read and run on $root"
      if (-not $WhatIf) { & icacls $root /grant "${AgentAccount}:(OI)(CI)RX" /T /C /Q | Out-Null }
    }
  }

  $std = Join-Path $env:ProgramFiles "LibreOffice\program"
  if ($dir -ne $std) {
    Say "  NOTE: LibreOffice is not in the standard folder. Add this line to apps\agent\.env and restart the agent service:"
    Say "        PRINTIO_SOFFICE_PATH=$(Join-Path $dir 'soffice.exe')"
  }
  $summary.Add("LibreOffice: ready in $dir (update check off, macros off, firewall blocked)")
}

if (-not $SkipLibreOffice) { Install-PrintioLibreOffice } else { $summary.Add("LibreOffice: skipped (-SkipLibreOffice)") }
# --- end section: libreoffice -----------------------------------------------------------------------------------------------

Say ""
Say "== Done =="
foreach ($line in $summary) { Say "  $line" }
if ($WhatIf) { Say "  (preview only: nothing was changed)" }
Say ""
Say "Check: on the website's Print page, choose a small Word file. It should say 'Converting to PDF on the print server...' and then"
Say "show the pages. The agent's log shows 'file converted to PDF'."
