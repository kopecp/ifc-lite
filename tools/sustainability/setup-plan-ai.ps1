param([string]$Uv = 'uv', [switch]$CpuOnly, [ValidateSet('cu126','cu128','cu130')][string]$Cuda)
$ErrorActionPreference = 'Stop'
if ($Cuda -and $CpuOnly) { throw 'Choose either -CpuOnly or -Cuda.' }
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if ($Uv -eq 'uv' -and (Test-Path -LiteralPath (Join-Path $repoRoot 'node_modules/.local-uv/uv.exe'))) {
    $Uv = (Resolve-Path -LiteralPath (Join-Path $repoRoot 'node_modules/.local-uv/uv.exe')).Path
}
$previousPython = $env:UV_PYTHON_INSTALL_DIR
$previousCache = $env:UV_CACHE_DIR
Push-Location -LiteralPath $repoRoot
try {
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $repoRoot 'node_modules/.local-uv/python'
    $env:UV_CACHE_DIR = Join-Path $repoRoot 'node_modules/.local-uv/cache'
    & $Uv python install 3.12 --no-bin
    if ($LASTEXITCODE -ne 0) { throw 'Python installation failed.' }
    $planPython = Join-Path $repoRoot '.venv-plan-ai/Scripts/python.exe'
    if (-not (Test-Path -LiteralPath $planPython)) {
        & $Uv venv --python 3.12 --managed-python .venv-plan-ai
        if ($LASTEXITCODE -ne 0) { throw 'Virtual environment creation failed.' }
    }
    $torchBuild = if ($Cuda) { $Cuda } else { 'cpu' }
    & $Uv pip install --python $planPython "torch==2.10.0+$torchBuild" "torchvision==0.25.0+$torchBuild" --index-url "https://download.pytorch.org/whl/$torchBuild"
    if ($LASTEXITCODE -ne 0) { throw "PyTorch installation failed for $torchBuild." }
    & $Uv pip install --python $planPython -r tools/sustainability/requirements-plan-ai.txt
    if ($LASTEXITCODE -ne 0) { throw 'Model dependency installation failed.' }
    & $planPython tools/sustainability/setup_plan_ai.py --download
    if ($LASTEXITCODE -ne 0) { throw 'Model asset installation failed.' }
    if (-not $CpuOnly) {
        & $Uv pip install --python $planPython onnx==1.20.1 onnxruntime-directml==1.24.4
        if ($LASTEXITCODE -ne 0) { throw 'DirectML dependency installation failed.' }
        & $planPython tools/sustainability/export_plan_ai.py
        if ($LASTEXITCODE -ne 0) { throw 'Local ONNX export failed.' }
    }
    Write-Output "Local model ready. Python executable $planPython"
} finally {
    $env:UV_PYTHON_INSTALL_DIR = $previousPython
    $env:UV_CACHE_DIR = $previousCache
    Pop-Location
}
