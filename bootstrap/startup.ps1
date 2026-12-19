# Caccia alla Frase - avvio sviluppo (Windows PowerShell).
# Prima esecuzione: setup completo (npm run setup). Poi: Nuxt dev su 0.0.0.0 (LAN).
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "ERRORE Node.js 24 LTS non trovato nel PATH."
  exit 1
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "ERRORE npm non trovato nel PATH."
  exit 1
}

node bootstrap/scripts/verify-env.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not (Test-Path "node_modules")) {
  npm run setup
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

npm run dev
exit $LASTEXITCODE
