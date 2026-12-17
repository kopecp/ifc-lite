# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param([ValidateRange(1024, 65535)][int] $Port = 5173, [switch] $NoBrowser, [switch] $Check)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
try {
    $python = Join-Path $repoRoot '.venv-sustainability/Scripts/python.exe'
    if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
        throw 'Local Python is missing. Run SETUP_WINDOWS.cmd first. If this folder was moved, run setup again.'
    }
    $arguments = @((Join-Path $PSScriptRoot 'windows-run.py'), '--root', $repoRoot, '--port', "$Port")
    if ($NoBrowser) { $arguments += '--no-browser' }
    if ($Check) { $arguments += '--check' }
    & $python @arguments
    if ($LASTEXITCODE -ne 0) { throw "Local viewer stopped with exit code $LASTEXITCODE." }
} catch {
    Write-Error -ErrorRecord $_
    exit 1
}
