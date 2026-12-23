#!/usr/bin/env bash
# Native smoke test of the Linux x64 portable package, for an x64 Linux machine or the GitHub-hosted ubuntu runner.
#
#   desktop/qa/linux-package-smoke.sh <scattafrase-<version>-linux-x64.tar.gz> [work-dir] [results.json]
#
# Run it from a checkout of the repository with the dependencies installed (npm ci): the test client (Node.js of this
# machine) drives the game like a browser would. The PACKAGE is started with a PATH that contains no node.
# Extracts into a folder with spaces and accents (permissions must survive), then runs desktop/qa/package-smoke.mjs:
# own runtime, port, /api/health, pages, catalogs, room and game, persistence, ordered stop, second start,
# backup and restore. Headless server qualification: the desktop launcher with a graphical session is not driven.
set -euo pipefail
ARCHIVE="$(cd "$(dirname "${1:?package archive}")" && pwd)/$(basename "$1")"
WORK="${2:-${TMPDIR:-/tmp}/scattafrase-linux-smoke}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "$(uname -m)" = x86_64 ] || { echo "This package is for x64 Linux; this machine is $(uname -m)" >&2; exit 2; }
rm -rf "$WORK"
mkdir -p "$WORK"
OUT="${3:-$WORK/linux-package-smoke.json}"
EXTRACT="$WORK/Prove di ScattaFrase àè"
mkdir -p "$EXTRACT"
tar xzf "$ARCHIVE" -C "$EXTRACT"
PACKAGE="$(ls -d "$EXTRACT"/scattafrase-*-linux-x64)"
for file in ScattaFrase ScattaFrase.desktop runtime/bin/node; do [ -x "$PACKAGE/$file" ] || { echo "not executable after extraction: $file" >&2; exit 1; }; done
echo "Package folder: $PACKAGE"
echo "Node.js of the test client: $(command -v node)"
node "$HERE/package-smoke.mjs" --package "$PACKAGE" --work "$WORK/run" --out "$OUT"
