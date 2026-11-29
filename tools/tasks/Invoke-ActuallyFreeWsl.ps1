#Requires -Version 7.0

<#
.SYNOPSIS
Runs one command inside Certifiable99's WSL (Ubuntu) as user
derickc, and exits with its exit code.

.DESCRIPTION
The small launcher every Actually Free scheduled task points
at (see Register-ActuallyFreeTasks.ps1). It exists because
the task's action runs under the vendored hidden-window shim,
which hands over a bare command line with no shell to
interpret anything: the WSL arguments arrive here as one
string and are split on spaces — every path Actually Free
uses is space-free, so the split is exact.

The clock for each act is the Windows task itself: on this
machine a WSL session stands only while something holds it
open, so the fleet's standing clocks here are Windows tasks
(FundingSpark's, One Inch Scale's and MemberSpark's
dispatches), and Actually Free's are too.

Copied in shape from MemberSpark's Invoke-MemberSparkWsl.ps1.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $WslArguments
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$wsl = (Get-Command wsl.exe).Source
& $wsl ($WslArguments -split ' ')
exit $LASTEXITCODE
