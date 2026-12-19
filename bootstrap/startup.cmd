@echo off
rem Caccia alla Frase - avvio sviluppo (Windows cmd.exe).
rem Prima esecuzione: setup completo (npm run setup). Poi: Nuxt dev su 0.0.0.0 (LAN).
setlocal
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo ERRORE Node.js 24 LTS non trovato nel PATH.
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo ERRORE npm non trovato nel PATH.
  exit /b 1
)

node bootstrap\scripts\verify-env.mjs
if errorlevel 1 exit /b 1

if not exist node_modules (
  call npm run setup
  if errorlevel 1 exit /b 1
)

call npm run dev
exit /b %errorlevel%
