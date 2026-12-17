# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param([switch] $InstallAI, [string] $WasmVersion = '')
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $repoRoot
try {
    $bundle = Test-Path -LiteralPath (Join-Path $repoRoot 'WINDOWS-BUNDLE.json')
    if ($bundle) {
        if (-not (Test-Path -LiteralPath 'apps/viewer/dist/index.html' -PathType Leaf)) {
            throw 'The Windows package is incomplete. Extract the entire ZIP into one folder before running setup.'
        }
        Write-Host 'Preparing the packaged viewer. Node.js, npm and Git are not needed.'
    } else {
        if (-not (Test-Path -LiteralPath '.git')) {
            throw 'This is a source archive without the prebuilt Windows viewer. Use the Windows package containing WINDOWS-BUNDLE.json, or follow LOCAL_DEVELOPMENT.md.'
        }
        $arguments = @{ Mode = 'setup' }
        if ($WasmVersion) { $arguments.WasmVersion = $WasmVersion }
        & (Join-Path $PSScriptRoot 'local-viewer.ps1') @arguments
    }
    # This existing installer verifies the pinned uv archive and puts Python,
    # caches and packages inside this folder. It never edits the machine PATH.
    & (Join-Path $PSScriptRoot 'setup-analysis.ps1')
    if ($InstallAI) {
        & (Join-Path $repoRoot 'tools/sustainability/setup-plan-ai.ps1') -Uv (Join-Path $repoRoot 'node_modules/.local-uv/uv.exe')
    }
    Write-Host 'Setup complete. Double-click START_WINDOWS.cmd.'
    if (-not $InstallAI) { Write-Host 'Optional AI weights were not downloaded. To add them later, run SETUP_WINDOWS.cmd -InstallAI.' }
} catch {
    Write-Error -ErrorRecord $_
    exit 1
} finally { Pop-Location }
