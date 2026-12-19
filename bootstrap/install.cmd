@echo off
rem Caccia alla Frase - installazione o aggiornamento di produzione (Windows cmd.exe).
rem Directory dati esterna (default %APPDATA%\spinphrase, oppure --data-dir DIR). Vedi docs\INSTALL.md.
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo ERRORE Node.js 24 LTS non trovato nel PATH.
  exit /b 1
)
node "%~dp0scripts\spinphrase.mjs" install %*
exit /b %errorlevel%
