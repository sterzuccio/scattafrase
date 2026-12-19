#!/usr/bin/env bash
# Caccia alla Frase - avvio di produzione in primo piano (macOS, Linux, Raspberry Pi OS 64 bit).
# Usa la directory dati esterna (default per sistema operativo, oppure --data-dir DIR), crea
# configurazione/dipendenze/build se mancano, stampa gli indirizzi LAN di Host, Board e Join.
# Ctrl+C (o SIGTERM) arresta il server in modo ordinato. Vedi docs/INSTALL.md.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "ERRORE Node.js 24 LTS non trovato nel PATH (vedi docs/INSTALL.md)." >&2
  exit 1
fi
exec node "$APP_DIR/bootstrap/scripts/spinphrase.mjs" start "$@"
