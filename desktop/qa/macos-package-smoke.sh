#!/usr/bin/env bash
# Native smoke test of the macOS Apple Silicon ZIP, for an arm64 Mac or the GitHub-hosted macos-14 runner.
#
#   desktop/qa/macos-package-smoke.sh <scattafrase-<version>-macos-arm64.zip> [work-dir] [results.json]
#
# Run it from a checkout of the repository with the dependencies installed (npm ci): the test client (Node.js of this
# machine) drives the game like a browser would. The APP is started with its own runtime and a PATH that contains no node.
# Extracts into a folder with spaces and accents, checks the signature (ad hoc is expected: not notarized, and the
# check does not disable Gatekeeper), then runs desktop/qa/package-smoke.mjs on the app's Resources folder: runtime,
# port, /api/health, pages, catalogs, room and game, persistence, ordered stop, second start, backup and restore.
# The native launcher window is covered by desktop/macos/qa-launcher.mjs and qa-app.mjs.
set -euo pipefail
ZIP="$(cd "$(dirname "${1:?package zip}")" && pwd)/$(basename "$1")"
WORK="${2:-${TMPDIR:-/tmp}/scattafrase-macos-smoke}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "$(uname -m)" = arm64 ] || { echo "This package is for Apple Silicon; this machine is $(uname -m)" >&2; exit 2; }
rm -rf "$WORK"
mkdir -p "$WORK"
OUT="${3:-$WORK/macos-package-smoke.json}"
EXTRACT="$WORK/Prove di ScattaFrase àè"
mkdir -p "$EXTRACT"
ditto -x -k "$ZIP" "$EXTRACT"
APP="$EXTRACT/ScattaFrase.app"
[ -x "$APP/Contents/MacOS/ScattaFrase" ] || { echo "launcher not executable after extraction" >&2; exit 1; }
codesign --verify --deep --strict "$APP"
lipo -archs "$APP/Contents/MacOS/ScattaFrase" | grep -qx arm64
echo "App: $APP"
echo "Node.js of the test client: $(command -v node)"
node "$HERE/package-smoke.mjs" --package "$APP/Contents/Resources" --work "$WORK/run" --out "$OUT"
