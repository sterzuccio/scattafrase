#!/usr/bin/env bash
# Caccia alla Frase - installazione o aggiornamento di produzione (macOS, Linux, Raspberry Pi OS 64 bit).
# Directory dati esterna (default per sistema operativo, oppure --data-dir DIR), configurazione
# con segreto generato, dipendenze dal package-lock, build, migrazioni con backup completo,
# verifica di salute. Non avvia il server e non installa servizi. Vedi docs/INSTALL.md.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "ERRORE Node.js 24 LTS non trovato nel PATH (vedi docs/INSTALL.md)." >&2
  exit 1
fi
exec node "$APP_DIR/bootstrap/scripts/spinphrase.mjs" install "$@"
