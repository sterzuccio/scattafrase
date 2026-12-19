# ScattaFrase - avvio di produzione in primo piano (Windows PowerShell).
# Directory dati esterna (default %APPDATA%\scattafrase, oppure --data-dir DIR). Vedi docs/INSTALL.md.
$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "ERRORE Node.js 24 LTS non trovato nel PATH (vedi docs/INSTALL.md)."
  exit 1
}
& node (Join-Path $AppDir "bootstrap\scripts\scattafrase.mjs") start @args
exit $LASTEXITCODE
