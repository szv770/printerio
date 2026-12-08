<#
  Printio: convert waiting Office files to PDF with LibreOffice, as the low-rights account printio-convert.

  NOT run by hand. install-extras.ps1 copies this file to C:\ProgramData\Printio\bin and registers the scheduled task
  "\Printio\Convert", which runs it as printio-convert. The print agent (printio-svc) drops a job folder in the shared folder and
  starts the task; this script converts every job folder that has request.json but no result.json yet, then exits.

  Why a separate account (security review 2026-12-08, H1): a document that breaks LibreOffice gets only printio-convert's rights.
  That account can read and write the shared convert folder and run LibreOffice. It cannot read the print agent's credential
  store or the website's keys, and LibreOffice is blocked from the network by Windows Firewall.

  Job folder layout (written by apps/agent/src/soffice.ts):
    input.<ext>                              the member's file (always this name; the original name never gets here)
    profile\user\registrymodifications.xcu   a fresh LibreOffice profile: macros off, links never updated, no recalculation
    out\                                     LibreOffice writes input.pdf here
    request.json                             written last: "ready"
  This script writes result.json: {"outcome": "exited"|"timeout"|"error", "code": <exit code>, "stderr": "..."}.

  Limits: one conversion at a time, $TimeoutSec per file (then the whole LibreOffice process tree is killed), and every process
  this script starts runs inside a Windows Job Object that caps each process at $MemoryMB of memory.
#>
param(
  [Parameter(Mandatory = $true)][string]$Soffice,
  [string]$Root = "C:\ProgramData\Printio\convert",
  [int]$TimeoutSec = 60,
  [int]$MemoryMB = 1536
)
$ErrorActionPreference = "Stop"

# The only import filter each file type may use (same list as IMPORT_FILTERS in apps/agent/src/soffice.ts).
$Filters = @{
  "docx" = "MS Word 2007 XML"; "doc" = "MS Word 97";
  "xlsx" = "Calc MS Excel 2007 XML"; "xls" = "MS Excel 97";
  "pptx" = "Impress MS PowerPoint 2007 XML"; "ppt" = "MS PowerPoint 97";
  "odt" = "writer8"; "ods" = "calc8"; "odp" = "impress8"; "rtf" = "Rich Text Format"
}

# Put THIS PowerShell process in a Job Object with a per-process memory cap. Every process it starts (soffice.exe, and the
# soffice.bin that starts) is created inside the same job, so there is no gap between starting LibreOffice and capping it.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PrintioJob {
  [StructLayout(LayoutKind.Sequential)]
  struct BASIC { public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize;
    public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)]
  struct IO { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)]
  struct EXTENDED { public BASIC Basic; public IO Io; public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit;
    public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed; }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr a, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXTENDED info, int len);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  const uint JOB_OBJECT_LIMIT_PROCESS_MEMORY = 0x100;
  public static void CapSelf(long bytes) {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Exception("CreateJobObject failed: " + Marshal.GetLastWin32Error());
    EXTENDED info = new EXTENDED();
    info.Basic.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
    info.ProcessMemoryLimit = new UIntPtr((ulong)bytes);
    if (!SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(EXTENDED))))
      throw new Exception("SetInformationJobObject failed: " + Marshal.GetLastWin32Error());
    if (!AssignProcessToJobObject(job, GetCurrentProcess()))
      throw new Exception("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
  }
}
"@
[PrintioJob]::CapSelf([int64]$MemoryMB * 1MB)

function Write-Result([string]$dir, [string]$outcome, $code, [string]$stderr) {
  $json = @{ outcome = $outcome; code = $code; stderr = $stderr } | ConvertTo-Json -Compress
  $tmp = Join-Path $dir "result.tmp"
  Set-Content -LiteralPath $tmp -Value $json -Encoding UTF8
  Move-Item -LiteralPath $tmp -Destination (Join-Path $dir "result.json") -Force # appears whole, never half-written
}

if (-not (Test-Path -LiteralPath $Soffice)) { throw "LibreOffice not found at $Soffice" }

foreach ($job in Get-ChildItem -LiteralPath $Root -Directory -Filter "job-*") {
  $dir = $job.FullName
  if (-not (Test-Path -LiteralPath (Join-Path $dir "request.json"))) { continue }
  if (Test-Path -LiteralPath (Join-Path $dir "result.json")) { continue }
  try {
    $inputs = @(Get-ChildItem -LiteralPath $dir -File -Filter "input.*")
    if ($inputs.Count -ne 1) { Write-Result $dir "error" $null "expected exactly one input file"; continue }
    $ext = $inputs[0].Extension.TrimStart(".").ToLowerInvariant()
    if (-not $Filters.ContainsKey($ext)) { Write-Result $dir "error" $null "file type not allowed"; continue }
    $profileUrl = ([Uri](Join-Path $dir "profile")).AbsoluteUri
    $outDir = Join-Path $dir "out"
    # A fixed argument list; every path is one Printio made under $Root (no spaces, nothing from the member).
    $argList = @(
      "-env:UserInstallation=$profileUrl", "--infilter=$($Filters[$ext])", "--headless", "--invisible", "--nodefault",
      "--nologo", "--nofirststartwizard", "--norestore", "--nolockcheck", "--convert-to", "pdf", "--outdir", $outDir, $inputs[0].FullName
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Soffice
    $psi.Arguments = ($argList | ForEach-Object { '"' + ($_ -replace '"', '') + '"' }) -join " "
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardError = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $errTask = $p.StandardError.ReadToEndAsync()
    if ($p.WaitForExit($TimeoutSec * 1000)) {
      $p.WaitForExit()
      $err = if ($errTask.Wait(2000)) { $errTask.Result } else { "" }
      if ($err.Length -gt 4000) { $err = $err.Substring(0, 4000) }
      Write-Result $dir "exited" $p.ExitCode $err
    } else {
      & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
      Write-Result $dir "timeout" $null ""
    }
  } catch {
    try { Write-Result $dir "error" $null ($_.Exception.Message) } catch { }
  } finally {
    # The profile can hold traces of the document: remove it now (the agent removes the rest of the folder).
    Remove-Item -LiteralPath (Join-Path $dir "profile") -Recurse -Force -ErrorAction SilentlyContinue
  }
}
