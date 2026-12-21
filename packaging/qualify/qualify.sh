#!/usr/bin/env bash
# ScattaFrase release qualification.
# Test tooling only: never part of the release package. Runs the documented
# install from the release archive and the runtime checks, and records the
# results as KEY=VALUE lines in <work>/results.env.
#
#   qualify.sh install <dist-dir> <work-dir>   checksum, extract, bootstrap/install.sh (default data dir), native module
#   qualify.sh runtime <dist-dir> <work-dir>   network probe, start, health, game, backup, check, SIGTERM, restart, restore, systemd unit
#
# The runtime phase is meant to run with the network disconnected (containers):
# QUALIFY_EXPECT_OFFLINE=1 turns an online network into a failure. HOME is
# isolated under the work directory, so the default data directory used by the
# documented install is a fresh one there (never the operator's real data).
# Any check that fails makes the phase exit non-zero.
set -euo pipefail

PHASE="${1:?phase}"
DIST="$(cd "${2:?dist dir}" && pwd)"
WORK="${3:?work dir}"
PORT="${QUALIFY_PORT:-3456}"
mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd)"
export HOME="$WORK/home"
mkdir -p "$HOME"
RESULTS="$WORK/results.env"
record() { echo "$1=$2" >> "$RESULTS"; echo "  $1=$2"; }
expect() { if [ "$2" = "$3" ]; then record "$1" "PASS ($2)"; else record "$1" "FAIL (got $2, expected $3)"; fi; }
finish() {
  if grep -q '=FAIL' "$RESULTS"; then echo "QUALIFY_$1=FAIL" >&2; exit 1; fi
  echo "QUALIFY_$1=PASS"
  exit 0
}
fail() { record "$1" "FAIL"; echo "FAILED: $1 ($2)" >&2; exit 1; }

ARCHIVE="$(cd "$DIST" && ls scattafrase-*.tar.gz | head -1)"
VERSION="${ARCHIVE#scattafrase-}"
VERSION="${VERSION%.tar.gz}"
APP="$WORK/scattafrase/scattafrase-$VERSION"

health() { curl -sf "http://127.0.0.1:$PORT/api/health" 2>/dev/null || true; }
wait_ready() {
  for _ in $(seq 1 240); do
    if health | grep -q '"status":"ready"'; then return 0; fi
    sleep 0.5
  done
  return 1
}
# start.sh execs the operator CLI, so $! is the process that receives SIGTERM and forwards it to the server.
SERVER_PID=""
stop_leftover() { if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then kill -TERM "$SERVER_PID"; wait "$SERVER_PID" || true; fi; }
trap stop_leftover EXIT
start_bg() {
  PORT="$PORT" "$APP/bootstrap/start.sh" > "$WORK/$1.log" 2>&1 &
  SERVER_PID=$!
}
# Sets EXIT_CODE to the exit code of background process $2, which must end by itself within $1
# seconds ("running" if it did not: it is then stopped). Called in this shell, never in $(...).
exit_within() {
  local pid="$2"
  for _ in $(seq 1 $(($1 * 4))); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid"
    wait "$pid" || true
    EXIT_CODE=running
    return
  fi
  EXIT_CODE=0
  wait "$pid" || EXIT_CODE=$?
}
stop_bg() {
  kill -TERM "$SERVER_PID"
  STOP_CODE=0
  wait "$SERVER_PID" || STOP_CODE=$?
  SERVER_PID=""
}

if [ "$PHASE" = install ]; then
  : > "$RESULTS"
  record OS "$(uname -s)"
  record ARCH "$(uname -m)"
  record NODE "$(node -v)"
  record NPM "$(npm -v)"
  if command -v sha256sum >/dev/null 2>&1; then (cd "$DIST" && sha256sum -c SHA256SUMS) || fail CHECKSUM "sha256sum"
  else (cd "$DIST" && shasum -a 256 -c SHA256SUMS) || fail CHECKSUM "shasum"; fi
  record CHECKSUM PASS
  mkdir -p "$WORK/scattafrase"
  tar -xzf "$DIST/$ARCHIVE" -C "$WORK/scattafrase"
  record INSTALL_PATH "$APP"
  if (cd "$WORK" && "$APP/bootstrap/install.sh" > "$WORK/install.log" 2>&1); then record CLEAN_INSTALL PASS; else tail -40 "$WORK/install.log" >&2; fail CLEAN_INSTALL "install.sh"; fi
  grep -q 'OK verifica di salute' "$WORK/install.log" && record INSTALL_HEALTH_CHECK PASS || fail INSTALL_HEALTH_CHECK "no health line"
  DATA_DIR="$(sed -n 's/^> Directory dati: //p' "$WORK/install.log" | head -1)"
  record DATA_DIR "$DATA_DIR"
  [ -d "$DATA_DIR" ] && [ -f "$DATA_DIR/config.env" ] && [ -f "$DATA_DIR/scattafrase.sqlite" ] || fail DATA_ROOT "missing files"
  case "$DATA_DIR" in "$APP"*) fail DATA_ROOT "inside the application" ;; esac
  case "$DATA_DIR" in "$HOME"/*) ;; *) fail DATA_ROOT "not the per-OS default under the isolated HOME" ;; esac
  expect DATA_DIR_MODE "$(stat -c %a "$DATA_DIR" 2>/dev/null || stat -f %Lp "$DATA_DIR")" 700
  expect CONFIG_MODE "$(stat -c %a "$DATA_DIR/config.env" 2>/dev/null || stat -f %Lp "$DATA_DIR/config.env")" 600
  record DATA_ROOT PASS
  SQLITE="$(cd "$APP" && node -e "const D=require('better-sqlite3');const db=new D(':memory:');console.log(db.prepare('select sqlite_version() v').get().v)")" || fail NATIVE_DEPENDENCY "better-sqlite3"
  record NATIVE_DEPENDENCY "PASS (better-sqlite3 prebuilt binary, SQLite $SQLITE)"
  [ -f "$APP/.output/server/index.mjs" ] && record PRODUCTION_BUILD PASS || fail PRODUCTION_BUILD ".output missing"
  [ ! -d "$APP/node_modules/@playwright/test" ] && record NO_TEST_TOOLING PASS || record NO_TEST_TOOLING FAIL
  finish INSTALL
fi

if [ "$PHASE" = runtime ]; then
  DATA_DIR="$(sed -n 's/^DATA_DIR=//p' "$RESULTS" | head -1)"
  if node -e "fetch('https://registry.npmjs.org/',{signal:AbortSignal.timeout(5000)}).then(()=>process.exit(0),()=>process.exit(1))"; then NETWORK=ONLINE; else NETWORK=OFFLINE; fi
  if [ "${QUALIFY_EXPECT_OFFLINE:-0}" = 1 ]; then expect NETWORK "$NETWORK" OFFLINE; else record NETWORK "$NETWORK"; fi

  start_bg start1
  wait_ready || { tail -30 "$WORK/start1.log" >&2; fail PRODUCTION_START "not ready"; }
  record PRODUCTION_START PASS
  health | grep -q "\"version\":\"$VERSION\"" && record VERSION_METADATA PASS || record VERSION_METADATA FAIL
  MIGRATIONS=("$APP"/database/migrations/[0-9][0-9][0-9][0-9]_*.sql)
  expect SCHEMA_VERSION "$(health | sed -n 's/.*"schemaVersion":\([0-9]*\).*/\1/p')" "${#MIGRATIONS[@]}"
  # The CLI prints the addresses only after it has seen the server ready (a settle time of about a second).
  for _ in $(seq 1 50); do grep -q 'Join (giocatori):' "$WORK/start1.log" && break; sleep 0.2; done
  grep -q 'Join (giocatori):' "$WORK/start1.log" && record LAN_URLS "$(sed -n 's/^ *Join (giocatori): *//p' "$WORK/start1.log" | head -1)" || record LAN_URLS FAIL
  CODE="$(curl -sf -X POST -H 'content-type: application/json' "http://127.0.0.1:$PORT/api/games" | sed -n 's/.*"code":"\([A-Z0-9]*\)".*/\1/p')"
  [ -n "$CODE" ] && record GAME_CREATED PASS || fail GAME_CREATED "no code"
  (cd "$APP" && PORT="$PORT" npm run --silent check > "$WORK/check-running.log" 2>&1) && record HEALTH_CHECK_RUNNING PASS || fail HEALTH_CHECK_RUNNING "npm run check"
  (cd "$APP" && npm run --silent backup > "$WORK/backup.log" 2>&1) && record BACKUP_WHILE_RUNNING PASS || fail BACKUP_WHILE_RUNNING "npm run backup"
  BACKUP_ID="$(sed -n 's/.*scattafrase-data-\([0-9TZ]*-[0-9a-f]*\)-manual\.tar\.gz$/\1/p' "$WORK/backup.log" | head -1)"
  [ -n "$BACKUP_ID" ] && record BACKUP_ID_FOUND "PASS ($BACKUP_ID)" || fail BACKUP_ID_FOUND "no manual backup in the output"
  (cd "$APP" && npm run --silent restore -- "$BACKUP_ID" --yes > "$WORK/restore-refused.log" 2>&1) && fail RESTORE_REFUSED_WHILE_RUNNING "accepted" || true
  grep -q 'sta usando questa directory dati' "$WORK/restore-refused.log" && record RESTORE_REFUSED_WHILE_RUNNING PASS || fail RESTORE_REFUSED_WHILE_RUNNING "message"
  stop_bg
  [ "$STOP_CODE" = 0 ] && record SIGTERM_STOP PASS || record SIGTERM_STOP "FAIL (exit $STOP_CODE)"
  [ ! -e "$DATA_DIR/.server.lock" ] && record LOCK_RELEASED PASS || record LOCK_RELEASED FAIL
  if [ ! -s "$DATA_DIR/scattafrase.sqlite-wal" ]; then record WAL_CHECKPOINTED PASS; else record WAL_CHECKPOINTED FAIL; fi

  # A release refuses to start without the tooling's data directory, also by hand and from another folder.
  (cd "$HOME" && PORT="$PORT" exec node "$APP/.output/server/index.mjs" > "$WORK/release-guard.log" 2>&1) &
  exit_within 20 $!
  GUARD="$EXIT_CODE"
  (cd "$APP" && PORT="$PORT" exec npm run --silent start > "$WORK/release-guard-npm.log" 2>&1) &
  exit_within 20 $!
  GUARD_NPM="$EXIT_CODE"
  if [ "$GUARD" != 0 ] && [ "$GUARD_NPM" != 0 ] && grep -q 'start the server with bootstrap/start' "$WORK/release-guard.log" && grep -q 'start the server with bootstrap/start' "$WORK/release-guard-npm.log"; then record RELEASE_GUARD PASS; else record RELEASE_GUARD "FAIL (exit $GUARD/$GUARD_NPM)"; fi

  start_bg start2
  wait_ready || fail RESTART "not ready"
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/lobby/$CODE")" = 200 ] && record PERSISTENCE_AFTER_RESTART PASS || record PERSISTENCE_AFTER_RESTART FAIL
  CODE_AFTER_BACKUP="$(curl -sf -X POST -H 'content-type: application/json' "http://127.0.0.1:$PORT/api/games" | sed -n 's/.*"code":"\([A-Z0-9]*\)".*/\1/p')"
  [ -n "$CODE_AFTER_BACKUP" ] && record GAME_CREATED_AFTER_BACKUP PASS || fail GAME_CREATED_AFTER_BACKUP "no code"
  stop_bg
  [ "$STOP_CODE" = 0 ] && record SIGTERM_STOP_RESTART PASS || record SIGTERM_STOP_RESTART "FAIL (exit $STOP_CODE)"

  set +e
  (cd "$APP" && npm run --silent restore -- "$BACKUP_ID" > "$WORK/restore-dry.log" 2>&1); DRY=$?
  set -e
  [ "$DRY" = 3 ] && record RESTORE_DRY_RUN PASS || record RESTORE_DRY_RUN FAIL
  (cd "$APP" && npm run --silent restore -- "$BACKUP_ID" --yes > "$WORK/restore.log" 2>&1) && record RESTORE_STOPPED PASS || fail RESTORE_STOPPED "restore"
  grep -q 'Stato precedente salvato in' "$WORK/restore.log" && record PRE_RESTORE_BACKUP PASS || record PRE_RESTORE_BACKUP FAIL
  (cd "$APP" && npm run --silent check > "$WORK/check-temporary.log" 2>&1) && record HEALTH_CHECK_AFTER_RESTORE PASS || fail HEALTH_CHECK_AFTER_RESTORE "npm run check"
  start_bg start3
  wait_ready || fail RESTART_AFTER_RESTORE "not ready"
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/lobby/$CODE")" = 200 ] && record RESTORED_DATA PASS || record RESTORED_DATA FAIL
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/lobby/$CODE_AFTER_BACKUP")" = 404 ] && record RESTORE_REPLACED_LATER_DATA PASS || record RESTORE_REPLACED_LATER_DATA FAIL
  stop_bg
  [ "$STOP_CODE" = 0 ] && record SIGTERM_STOP_AFTER_RESTORE PASS || record SIGTERM_STOP_AFTER_RESTORE "FAIL (exit $STOP_CODE)"

  if command -v systemd-analyze >/dev/null 2>&1; then
    (cd "$APP" && node bootstrap/scripts/scattafrase.mjs service > "$WORK/scattafrase.service")
    if systemd-analyze verify "$WORK/scattafrase.service" > "$WORK/systemd-verify.log" 2>&1; then record SYSTEMD_UNIT_VERIFY PASS; else cat "$WORK/systemd-verify.log" >&2; record SYSTEMD_UNIT_VERIFY FAIL; fi
  else
    record SYSTEMD_UNIT_VERIFY NOT_APPLICABLE
  fi
  finish RUNTIME
fi

echo "Uso: qualify.sh <install|runtime> <dist-dir> <work-dir>" >&2
exit 2
