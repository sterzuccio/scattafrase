#!/usr/bin/env bash
# Caccia alla Frase - avvio sviluppo (macOS/Linux).
# Prima esecuzione: setup completo (npm run setup). Poi: Nuxt dev su 0.0.0.0 (LAN).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "ERRORE Node.js 24 LTS non trovato nel PATH." >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "ERRORE npm non trovato nel PATH." >&2
  exit 1
fi

node bootstrap/scripts/verify-env.mjs

if [ ! -d node_modules ]; then
  npm run setup
fi

exec npm run dev
