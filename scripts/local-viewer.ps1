# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

<#
.SYNOPSIS
Run this checkout on Windows with its pinned pnpm and Git Bash.
.EXAMPLE
.\scripts\local-viewer.ps1 -Mode setup -WasmVersion 17.0.0
.EXAMPLE
.\scripts\local-viewer.ps1
#>
[CmdletBinding()]
param(
    [ValidateSet('setup', 'dev', 'build', 'typecheck', 'test', 'collab', 'setup-analysis', 'analysis')]
    [string] $Mode = 'dev',
    [string] $WasmVersion = '',
    [ValidateRange(1024, 65535)]
    [int] $Port = 5173,
    [string] $BashPath = 'C:\Program Files\Git\bin\bash.exe'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$previousPath = $env:PATH
$previousScriptShell = $env:npm_config_script_shell
$previousCollabHost = $env:COLLAB_HOST

function Invoke-ProjectPnpm {
    param([string[]] $Arguments)
    & corepack pnpm @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "pnpm failed (exit $LASTEXITCODE). See the diagnostic above."
    }
}

Push-Location $repoRoot
try {
    if ($Mode -eq 'setup-analysis') {
        & "$PSScriptRoot\setup-analysis.ps1"
        return
    }
    if ($Mode -eq 'analysis') {
        $python = '.venv-sustainability\Scripts\python.exe'
        if (-not (Test-Path -LiteralPath $python)) { throw 'Run -Mode setup-analysis first.' }
        $previousViewerPort = $env:IFC_LITE_VIEWER_PORT
        try {
            $env:IFC_LITE_VIEWER_PORT = "$Port"
            & $python tools/sustainability/server.py
            if ($LASTEXITCODE -ne 0) { throw 'Analysis server stopped.' }
        } finally { $env:IFC_LITE_VIEWER_PORT = $previousViewerPort }
        return
    }
    if (-not (Test-Path -LiteralPath $BashPath -PathType Leaf)) {
        throw 'Install Git for Windows, or pass -BashPath with the path to bash.exe.'
    }
    if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) {
        throw 'Corepack is required. Install Node.js with Corepack before running this script.'
    }

    # Turbo starts nested pnpm commands. Give them the same pinned version,
    # without replacing the machine-wide pnpm or changing the system PATH.
    $shimDirectory = Join-Path $repoRoot 'node_modules/.local-corepack'
    # Concurrent launches (e.g. viewer and relay) must not rewrite a shim
    # while the other process is creating it or using it for a nested task.
    $shimLock = [System.Threading.Mutex]::new($false, 'Local\IfcLiteViewerCorepack')
    try {
        try { $locked = $shimLock.WaitOne(30000) }
        catch [System.Threading.AbandonedMutexException] { $locked = $true }
        if (-not $locked) { throw 'Timed out preparing the local Corepack shims.' }
        try {
            $shim = Join-Path $shimDirectory 'pnpm.cmd'
            if (-not (Test-Path -LiteralPath $shim -PathType Leaf)) {
                New-Item -ItemType Directory -Force -Path $shimDirectory | Out-Null
                & corepack enable --install-directory $shimDirectory pnpm
                if ($LASTEXITCODE -ne 0) { throw 'Could not create the local Corepack shims.' }
            }
        }
        finally { $shimLock.ReleaseMutex() }
    }
    finally { $shimLock.Dispose() }
    $env:PATH = "$shimDirectory;$previousPath"
    # Some existing workspace scripts use POSIX shell syntax. Turbo explicitly
    # passes this setting to its child tasks (see globalPassThroughEnv).
    $env:npm_config_script_shell = $BashPath

    switch ($Mode) {
        'setup' {
            Invoke-ProjectPnpm -Arguments @('install', '--frozen-lockfile')
            $fetchArguments = @('scripts/fetch-prebuilt-wasm.mjs')
            if ($WasmVersion) { $fetchArguments += @('--version', $WasmVersion) }
            & node @fetchArguments
            if ($LASTEXITCODE -ne 0) {
                throw 'No compatible WASM runtime was installed. See the fetch diagnostic above.'
            }
        }
        'build' {
            Invoke-ProjectPnpm -Arguments @('build', '--filter=@ifc-lite/viewer')
        }
        'dev' {
            if (-not (Test-Path 'packages/wasm/pkg/ifc-lite_bg.wasm')) {
                throw 'Run this script with -Mode setup first to install the WASM runtime.'
            }
            Invoke-ProjectPnpm -Arguments @('build', '--filter=@ifc-lite/viewer...', '--filter=!@ifc-lite/viewer')
            Invoke-ProjectPnpm -Arguments @('--filter', '@ifc-lite/viewer', 'dev', '--host', '127.0.0.1', '--port', "$Port", '--strictPort')
        }
        'typecheck' {
            Invoke-ProjectPnpm -Arguments @('typecheck')
        }
        'test' {
            Invoke-ProjectPnpm -Arguments @('test', '--filter=@ifc-lite/viewer')
        }
        'collab' {
            # Caddy handles the VPN interface and TLS. Keep the relay private.
            $env:COLLAB_HOST = '127.0.0.1'
            if ([string]::IsNullOrWhiteSpace($env:COLLAB_TOKEN_SECRET)) {
                throw 'Set COLLAB_TOKEN_SECRET as described in docs/guide/local-vpn-collaboration.md before starting the relay.'
            }
            Invoke-ProjectPnpm -Arguments @('collab:server')
        }
    }
}
finally {
    $env:PATH = $previousPath
    $env:npm_config_script_shell = $previousScriptShell
    $env:COLLAB_HOST = $previousCollabHost
    Pop-Location
}
