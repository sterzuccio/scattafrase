#!/usr/bin/env bash
# Upgrade and rollback qualification. Test tooling only.
#
#   packaging/qualify/upgrade-rollback.sh <repo> <old-commit> <dist-dir> <work-dir>
#
# 1. builds an older release from <old-commit> (an earlier release, e.g. the previous
#    merge, schema 7) and runs it on an external data directory with real data;
# 2. upgrades with the documented install of the release archive (automatic
#    pre-migration backup, migration, health check) and checks the data;
# 3. rolls back as documented in docs/OPERATIONS.md: stop, restore the
#    pre-migration backup with the new release, start the old release, verify.
# Results: <work-dir>/results-upgrade.env (KEY=VALUE).
set -euo pipefail

REPO="$(cd "${1:?repo}" && pwd)"
OLD_COMMIT="${2:?old commit}"
DIST="$(cd "${3:?dist dir}" && pwd)"
WORK="${4:?work dir}"
PORT="${QUALIFY_PORT:-3457}"
mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd)"
RESULTS="$WORK/results-upgrade.env"
: > "$RESULTS"
record() { echo "$1=$2" >> "$RESULTS"; echo "  $1=$2"; }
fail() { record "$1" "FAIL"; echo "FAILED: $1 ($2)" >&2; exit 1; }

ARCHIVE="$(cd "$DIST" && ls scattafrase-*.tar.gz | head -1)"
VERSION="${ARCHIVE#scattafrase-}"
VERSION="${VERSION%.tar.gz}"
OLD="$WORK/old"
NEW="$WORK/scattafrase-$VERSION"
DATA="$WORK/data"

health() { curl -sf "http://127.0.0.1:$PORT/api/health" 2> /dev/null || true; }
wait_ready() {
  for _ in $(seq 1 240); do
    if health | grep -q '"status":"ready"'; then return 0; fi
    sleep 0.5
  done
  return 1
}
lobby_status() { curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/lobby/$1"; }
new_game() { curl -sf -X POST -H 'content-type: application/json' "http://127.0.0.1:$PORT/api/games" | sed -n 's/.*"code":"\([A-Z0-9]*\)".*/\1/p'; }
start_old() {
  (cd "$OLD" && exec env SCATTAFRASE_DATA_DIR="$DATA" PORT="$PORT" HOST=127.0.0.1 node --env-file="$DATA/config.env" .output/server/index.mjs > "$WORK/$1.log" 2>&1) &
  SERVER_PID=$!
}
start_new() {
  PORT="$PORT" HOST=127.0.0.1 "$NEW/bootstrap/start.sh" --data-dir "$DATA" > "$WORK/$1.log" 2>&1 &
  SERVER_PID=$!
}
stop_server() {
  kill -TERM "$SERVER_PID"
  STOP_CODE=0
  wait "$SERVER_PID" || STOP_CODE=$?
  SERVER_PID=""
}
SERVER_PID=""
stop_leftover() { if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then kill -TERM "$SERVER_PID"; wait "$SERVER_PID" || true; fi; }
trap stop_leftover EXIT

record OLD_COMMIT "$(git -C "$REPO" rev-parse --short "$OLD_COMMIT")"
mkdir -p "$OLD"
git -C "$REPO" archive "$OLD_COMMIT" | tar -xf - -C "$OLD"
(cd "$OLD" && npm ci --no-fund --no-audit > "$WORK/old-install.log" 2>&1 && npm run build > "$WORK/old-build.log" 2>&1) || fail OLD_BUILD "npm ci/build of $OLD_COMMIT"
record OLD_BUILD PASS

mkdir -p "$DATA/phrases/it"
chmod 700 "$DATA"
printf 'NUXT_SESSION_SECRET=%s\n' "$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")" > "$DATA/config.env"
chmod 600 "$DATA/config.env"
cp "$OLD/examples/phrases/it/facile.json" "$DATA/phrases/it/serata.json"

start_old old-1
wait_ready || fail OLD_START "not ready"
record OLD_VERSION "$(health | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')"
OLD_SCHEMA="$(health | sed -n 's/.*"schemaVersion":\([0-9]*\).*/\1/p')"
record OLD_SCHEMA "$OLD_SCHEMA"
GAME_OLD="$(new_game)"
[ -n "$GAME_OLD" ] && record OLD_DATA_CREATED PASS || fail OLD_DATA_CREATED "game"
stop_server

mkdir -p "$WORK"
tar -xzf "$DIST/$ARCHIVE" -C "$WORK"
(cd "$WORK" && "$NEW/bootstrap/install.sh" --data-dir "$DATA" > "$WORK/upgrade-install.log" 2>&1) || { tail -30 "$WORK/upgrade-install.log" >&2; fail UPGRADE_INSTALL "install.sh"; }
record UPGRADE_INSTALL PASS
grep -q 'Backup completo prima della migrazione' "$WORK/upgrade-install.log" && record PRE_MIGRATION_BACKUP PASS || fail PRE_MIGRATION_BACKUP "no backup line"
grep -q 'OK verifica di salute' "$WORK/upgrade-install.log" && record UPGRADE_HEALTH_CHECK PASS || fail UPGRADE_HEALTH_CHECK "no health line"
start_new new-1
wait_ready || fail UPGRADE_START "not ready"
record NEW_VERSION "$(health | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')"
record NEW_SCHEMA "$(health | sed -n 's/.*"schemaVersion":\([0-9]*\).*/\1/p')"
[ "$(lobby_status "$GAME_OLD")" = 200 ] && record DATA_PRESERVED_AFTER_UPGRADE PASS || record DATA_PRESERVED_AFTER_UPGRADE FAIL
[ -f "$DATA/phrases/it/serata.json" ] && record CONTENT_PRESERVED_AFTER_UPGRADE PASS || record CONTENT_PRESERVED_AFTER_UPGRADE FAIL
GAME_NEW="$(new_game)"
[ -n "$GAME_NEW" ] && record NEW_DATA_CREATED PASS || fail NEW_DATA_CREATED "game"
stop_server
[ "$STOP_CODE" = 0 ] && record UPGRADE_SIGTERM_STOP PASS || record UPGRADE_SIGTERM_STOP "FAIL (exit $STOP_CODE)"

# Rollback (docs/OPERATIONS.md section 5).
(cd "$NEW" && npm run --silent backup:list -- --data-dir "$DATA") > "$WORK/rollback-list.log" 2>&1
PRE_ID="$(grep ' pre-migration ' "$WORK/rollback-list.log" | head -1 | cut -d' ' -f1)"
[ -n "$PRE_ID" ] || fail ROLLBACK_BACKUP_FOUND "no pre-migration backup listed"
record ROLLBACK_BACKUP_FOUND "PASS ($PRE_ID)"
(cd "$NEW" && npm run --silent restore -- "$PRE_ID" --yes --data-dir "$DATA") > "$WORK/rollback-restore.log" 2>&1 || fail ROLLBACK_RESTORE "restore"
record ROLLBACK_RESTORE PASS
start_old old-2
wait_ready || { tail -20 "$WORK/old-2.log" >&2; fail ROLLBACK_START_OLD "not ready"; }
record ROLLBACK_VERSION "$(health | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')"
ROLLBACK_SCHEMA="$(health | sed -n 's/.*"schemaVersion":\([0-9]*\).*/\1/p')"
[ "$ROLLBACK_SCHEMA" = "$OLD_SCHEMA" ] && record ROLLBACK_SCHEMA "PASS ($ROLLBACK_SCHEMA)" || record ROLLBACK_SCHEMA "FAIL ($ROLLBACK_SCHEMA, expected $OLD_SCHEMA)"
[ "$(lobby_status "$GAME_OLD")" = 200 ] && record ROLLBACK_DATA_BEFORE_UPGRADE PASS || record ROLLBACK_DATA_BEFORE_UPGRADE FAIL
[ "$(lobby_status "$GAME_NEW")" = 404 ] && record ROLLBACK_EXCLUDES_POST_UPGRADE_DATA PASS || record ROLLBACK_EXCLUDES_POST_UPGRADE_DATA FAIL
[ -f "$DATA/phrases/it/serata.json" ] && record ROLLBACK_CONTENT PASS || record ROLLBACK_CONTENT FAIL
stop_server
[ "$STOP_CODE" = 0 ] && record ROLLBACK_SIGTERM_STOP PASS || record ROLLBACK_SIGTERM_STOP "FAIL (exit $STOP_CODE)"
grep -q '=FAIL' "$RESULTS" && exit 1
record UPGRADE_ROLLBACK PASS
