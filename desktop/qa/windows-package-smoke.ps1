# Native smoke test of the Windows x64 portable ZIP, for a Windows machine or the GitHub-hosted windows-latest runner.
#
#   pwsh -File desktop/qa/windows-package-smoke.ps1 -Zip <scattafrase-<version>-windows-x64.zip> [-Work <folder>] [-Out <results.json>]
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File desktop/qa/windows-package-smoke.ps1 -Zip <zip>
#
# Run it from a checkout of the repository with the dependencies installed (npm ci): the test client (Node.js of this
# machine) drives the game like a browser would. The PACKAGE is started with a PATH that contains no node.
# It extracts the ZIP into a folder whose name has spaces and accents, then runs desktop/qa/package-smoke.mjs with the
# native launcher (ScattaFrase.exe): runtime included, start without a system Node.js, port, /api/health, pages,
# catalogs, room and game, persistence, ordered stop, second start, backup and restore.
param(
  [Parameter(Mandatory = $true)][string]$Zip,
  [string]$Work = '',
  [string]$Out = ''
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $Work) { $Work = Join-Path ([System.IO.Path]::GetTempPath()) 'scattafrase-windows-smoke' }
if (-not $Out) { $Out = Join-Path $Work 'windows-package-smoke.json' }
$Zip = (Resolve-Path $Zip).Path
if (Test-Path $Work) { Remove-Item -Recurse -Force $Work }
New-Item -ItemType Directory -Force -Path $Work | Out-Null

$extractRoot = Join-Path $Work 'Prove di ScattaFrase àè'
New-Item -ItemType Directory -Force -Path $extractRoot | Out-Null
Expand-Archive -LiteralPath $Zip -DestinationPath $extractRoot -Force
$package = Join-Path $extractRoot 'ScattaFrase'
$exe = Join-Path $package 'ScattaFrase.exe'
if (-not (Test-Path $exe)) { throw "ScattaFrase.exe not found in $package" }
if (-not (Test-Path (Join-Path $package 'runtime\node.exe'))) { throw 'runtime\node.exe not found in the package' }

Write-Host "Package folder: $package"
Write-Host "Node.js of the test client: $((Get-Command node).Source)"
& node (Join-Path $repo 'desktop\qa\package-smoke.mjs') --package $package --exe $exe --work (Join-Path $Work 'run') --out $Out
$code = $LASTEXITCODE
Write-Host "Results: $Out (exit $code)"
exit $code
