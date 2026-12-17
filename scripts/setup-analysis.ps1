# SPDX-License-Identifier: MPL-2.0
# Invoked from the project root by local-viewer.ps1.
$ErrorActionPreference = 'Stop'
$tool = Join-Path $PWD 'node_modules/.local-uv'
$uv = Join-Path $tool 'uv.exe'
$previousPython = $env:UV_PYTHON_INSTALL_DIR
$previousCache = $env:UV_CACHE_DIR
try {
    if (-not (Test-Path -LiteralPath $uv)) {
        New-Item -ItemType Directory -Force -Path $tool | Out-Null
        $archive = Join-Path $tool 'uv.zip'
        Invoke-WebRequest 'https://github.com/astral-sh/uv/releases/download/0.13.17/uv-x86_64-pc-windows-msvc.zip' -OutFile $archive
        if ((Get-FileHash $archive).Hash -ne '36F0B1614657755DB8782842A627BC56F293A6275CFC5D14FA2D62B215646A55') {
            throw 'Unexpected uv archive digest.'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath $tool -Force
    }
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $tool 'python'
    $env:UV_CACHE_DIR = Join-Path $tool 'cache'
    $python = '.venv-sustainability\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $python)) {
        & $uv venv .venv-sustainability --python 3.12
        if ($LASTEXITCODE -ne 0) { throw 'Could not create analysis environment.' }
    }
    & $uv pip install --python $python -r tools/sustainability/requirements.txt
    if ($LASTEXITCODE -ne 0) { throw 'Could not install analysis dependencies.' }
} finally {
    $env:UV_PYTHON_INSTALL_DIR = $previousPython
    $env:UV_CACHE_DIR = $previousCache
}
