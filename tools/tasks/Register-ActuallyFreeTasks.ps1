#Requires -Version 7.0

<#
.SYNOPSIS
Registers Actually Free's Windows scheduled tasks on
Certifiable99 (#62).

.DESCRIPTION
The clock for Actually Free's scheduled work, in the shape
the fleet's working clocks take on this machine (modelled on
MemberSpark's Register-MemberSparkTasks.ps1):

- Windows Task Scheduler tasks under the owner's Interactive
  logon (never S4U), each launching through the vendored
  hidden-window shim (C:\Git\Certifiable99\scripts\run-hidden.vbs,
  always with //B) so no console window ever appears on the
  owner's desktop.
- Each task's action is pwsh running a small wrapper here;
  the wrapper runs the work inside WSL with wsl.exe -d
  Ubuntu -u derickc. Measured on this machine (2026-11-10,
  by the MemberSpark clock work): a systemd timer inside
  WSL fires only while a WSL session stands open, so on
  this machine the standing clocks are these Windows tasks.

Tasks:
- 'Certifiable99 Actually Free Scenario Review Dispatch' —
  twice daily, 23:10 and 11:10 America/Dawson_Creek (06:10
  and 18:10 UTC, the slots the workflow's GitHub cron used
  to name): dispatches the Scenario Review workflow (#62).
  Its dispatcher stands in the WSL standing home
  (~/standing/actually-free) rather than a repo checkout —
  this machine holds no standing Actually Free checkout.
  The script's canonical home is tools/ in the repo; the
  standing-home copy is byte-identical.

Idempotent: an existing task of the same name is replaced.
Registering machine state only ever happens by running this
script by hand — never as a side effect of anything else.

The task principal is built from the session's USERDOMAIN,
which in a non-interactive session here reads WORKGROUP and
maps to no account; the account the standing tasks carry is
this machine's own, so USERDOMAIN is set from the machine's
name first (the MemberSpark one-task acts do the same).

.EXAMPLE
.\Register-ActuallyFreeTasks.ps1
Registers the Scenario Review dispatch task.
#>

[CmdletBinding()]
param(
    [string] $StandingWslPath = '/home/derickc/standing/actually-free'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:USERDOMAIN -eq 'WORKGROUP') {
    $env:USERDOMAIN = $env:COMPUTERNAME
}

$ShimPath = 'C:\Git\Certifiable99\scripts\run-hidden.vbs'
$PwshPath = 'C:\Program Files\PowerShell\7\pwsh.exe'

function New-ActuallyFreeTask {
    param(
        [Parameter(Mandatory)] [string] $Name,
        [Parameter(Mandatory)] [string] $Launcher,
        [Parameter(Mandatory)] [string] $WrapperName,
        [Parameter(Mandatory)] $Trigger,
        [int] $ExecutionMinutes = 10
    )

    $wslArgs = '-d Ubuntu -u derickc -- bash ' + $StandingWslPath + '/' + $Launcher
    # The WSL arguments never cross a command line as a quoted
    # string: wscript's own argument parsing strips the quotes
    # from a pre-quoted argument, so a task that passes
    # -WslArguments "..." through the shim reaches pwsh with
    # the string unbound and fails at every trigger (the
    # fleet's ol-m8d lesson, proven on MemberSpark's clocks
    # 2026-11-10). Instead each task gets a small wrapper
    # script here, holding the arguments as a PowerShell
    # literal inside the file, and the task's action names
    # only the wrapper — two plain paths, which survive the
    # shim intact.
    $wrapperPath = Join-Path $PSScriptRoot $WrapperName
    Set-Content -Path $wrapperPath -Encoding utf8 -Value `
        "& `"`$PSScriptRoot\Invoke-ActuallyFreeWsl.ps1`" -WslArguments `"$wslArgs`""
    $wscriptPath = (Get-Command wscript.exe).Source
    $argumentList = "//B //nologo `"$ShimPath`" `"$PwshPath`" `"$wrapperPath`""
    $action = New-ScheduledTaskAction -Execute $wscriptPath -Argument $argumentList
    $settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable `
        -ExecutionTimeLimit (New-TimeSpan -Minutes $ExecutionMinutes)
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" `
        -LogonType Interactive -RunLevel Limited

    if (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $Name -Confirm:$false
    }
    Register-ScheduledTask -TaskName $Name -Action $action -Trigger $Trigger `
        -Settings $settings -Principal $principal | Out-Null
    Get-ScheduledTask -TaskName $Name | Select-Object TaskName, State
}

# Twice a day, at 23:10 and 11:10 — the Scenario Review's
# clock (#62): 06:10 and 18:10 UTC on the household clock,
# which stands at UTC-7 all year.
$scenarioReviewTriggers = @(
    (New-ScheduledTaskTrigger -Daily -At '23:10'),
    (New-ScheduledTaskTrigger -Daily -At '11:10')
)
New-ActuallyFreeTask -Name 'Certifiable99 Actually Free Scenario Review Dispatch' `
    -Launcher 'scenario-review-dispatch.sh' `
    -WrapperName 'Invoke-ActuallyFreeScenarioReview.ps1' -Trigger $scenarioReviewTriggers
