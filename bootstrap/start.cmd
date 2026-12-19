@echo off
rem ScattaFrase - avvio di produzione in primo piano (Windows cmd.exe).
rem Directory dati esterna (default %APPDATA%\scattafrase, oppure --data-dir DIR). Vedi docs\INSTALL.md.
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo ERRORE Node.js 24 LTS non trovato nel PATH.
  exit /b 1
)
node "%~dp0scripts\scattafrase.mjs" start %*
exit /b %errorlevel%
